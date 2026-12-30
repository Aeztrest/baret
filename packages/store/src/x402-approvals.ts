import { z } from "zod";
import type { Queryable } from "./sql.js";

/**
 * The owner's approvals of single x402 payments (TB.24g). A payment above the owner's
 * `approveAbove` waits until the owner says yes to exactly its terms, through a one-time
 * link; the agent never holds the link's token. An approval is used once, by the one
 * verdict that lets the payment be signed.
 */

/** What the owner approves. `payTo` is kept lower-cased; `origin` is the site's origin. */
export interface ApprovalTerms {
  chain: string;
  asset: string;
  payTo: string;
  amount: string;
  origin: string;
  scheme: string;
}

export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired" | "used";

export interface Approval {
  id: string;
  keyId: string;
  terms: ApprovalTerms;
  status: ApprovalStatus;
  createdAt: Date;
  /** Until when the owner may decide. */
  expiresAt: Date;
}

/** Requests a key may have waiting at once: the owner is not flooded by one agent. */
export const MAX_PENDING_APPROVALS = 10;
/** How long an approved payment may wait to be used, from the owner's decision. */
export const APPROVAL_USE_SECONDS = 900;

export class ApprovalLimitError extends Error {
  override name = "ApprovalLimitError";
}

const row = z.object({
  id: z.string(),
  key_id: z.string(),
  chain: z.string(),
  asset: z.string(),
  pay_to: z.string(),
  amount: z.string(),
  origin: z.string(),
  scheme: z.string(),
  status: z.enum(["pending", "approved", "rejected"]),
  created_at: z.coerce.date(),
  expires_at: z.coerce.date(),
  decided_at: z.coerce.date().nullable(),
  used_at: z.coerce.date().nullable(),
});

const COLUMNS = `id::text AS id, key_id::text AS key_id, chain, asset, pay_to, amount::text AS amount,
  origin, scheme, status, created_at, expires_at, decided_at, used_at`;

function approvalOf(raw: unknown, now: Date): Approval {
  const r = row.parse(raw);
  const useBy = r.decided_at ? r.decided_at.getTime() + APPROVAL_USE_SECONDS * 1000 : 0;
  const status: ApprovalStatus =
    r.used_at !== null
      ? "used"
      : r.status === "pending" && r.expires_at <= now
        ? "expired"
        : r.status === "approved" && useBy <= now.getTime()
          ? "expired"
          : r.status;
  return {
    id: r.id,
    keyId: r.key_id,
    terms: {
      chain: r.chain,
      asset: r.asset,
      payTo: r.pay_to,
      amount: r.amount,
      origin: r.origin,
      scheme: r.scheme,
    },
    status,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
  };
}

export async function createApproval(
  q: Queryable,
  a: {
    keyId: string;
    terms: ApprovalTerms;
    termsHash: string;
    tokenHash: string;
    expiresAt: Date;
    now: Date;
  },
): Promise<Approval> {
  const waiting = await q.query(
    `SELECT count(*)::int AS n FROM x402_approvals
     WHERE key_id = $1 AND status = 'pending' AND expires_at > $2`,
    [a.keyId, a.now.toISOString()],
  );
  if (z.object({ n: z.number() }).parse(waiting.rows[0]).n >= MAX_PENDING_APPROVALS) {
    throw new ApprovalLimitError(`${MAX_PENDING_APPROVALS} approvals are already waiting`);
  }
  const t = a.terms;
  const res = await q.query(
    `INSERT INTO x402_approvals
       (key_id, chain, asset, pay_to, amount, origin, scheme, terms_hash, token_hash, created_at, expires_at)
     VALUES ($1, $2, $3, lower($4), $5::numeric, $6, $7, $8, $9, $10, $11)
     RETURNING ${COLUMNS}`,
    [
      a.keyId,
      t.chain,
      t.asset,
      t.payTo,
      t.amount,
      t.origin,
      t.scheme,
      a.termsHash,
      a.tokenHash,
      a.now.toISOString(),
      a.expiresAt.toISOString(),
    ],
  );
  return approvalOf(res.rows[0], a.now);
}

/** A key's approval request; null when it is not that key's. */
export async function findApproval(
  q: Queryable,
  keyId: string,
  id: string,
  now: Date,
): Promise<Approval | null> {
  const res = await q.query(`SELECT ${COLUMNS} FROM x402_approvals WHERE id = $1 AND key_id = $2`, [
    id,
    keyId,
  ]);
  return res.rows[0] ? approvalOf(res.rows[0], now) : null;
}

/** The request a link's token opens, for the owner to read before deciding. */
export async function approvalByToken(
  q: Queryable,
  tokenHash: string,
  now: Date,
): Promise<Approval | null> {
  const res = await q.query(`SELECT ${COLUMNS} FROM x402_approvals WHERE token_hash = $1`, [
    tokenHash,
  ]);
  return res.rows[0] ? approvalOf(res.rows[0], now) : null;
}

/** The owner's decision; null when the link's request is not waiting any more. */
export async function decideApproval(
  q: Queryable,
  tokenHash: string,
  decision: "approved" | "rejected",
  now: Date,
): Promise<Approval | null> {
  const res = await q.query(
    `UPDATE x402_approvals SET status = $2, decided_at = $3
     WHERE token_hash = $1 AND status = 'pending' AND expires_at > $3
     RETURNING ${COLUMNS}`,
    [tokenHash, decision, now.toISOString()],
  );
  return res.rows[0] ? approvalOf(res.rows[0], now) : null;
}

/** The account's newest approval requests, waiting ones first. */
export async function accountApprovals(
  q: Queryable,
  accountId: string,
  limit: number,
  now: Date,
): Promise<Approval[]> {
  const res = await q.query(
    `SELECT ${COLUMNS} FROM x402_approvals
     WHERE key_id IN (SELECT k.id FROM api_keys k WHERE k.account_id = $1)
     ORDER BY (status = 'pending' AND expires_at > $2) DESC, created_at DESC LIMIT $3`,
    [accountId, now.toISOString(), limit],
  );
  return res.rows.map((r) => approvalOf(r, now));
}

/**
 * The signed-in owner's decision (ADR-0035). "closed": decided, used or expired before this
 * one; null: no request of this account's live keys has the id.
 */
export async function decideAccountApproval(
  q: Queryable,
  accountId: string,
  id: string,
  decision: "approved" | "rejected",
  now: Date,
): Promise<Approval | "closed" | null> {
  const OWN = `id = $1 AND key_id IN
    (SELECT k.id FROM api_keys k WHERE k.account_id = $2 AND k.revoked_at IS NULL)`;
  const res = await q.query(
    `UPDATE x402_approvals SET status = $3, decided_at = $4
     WHERE ${OWN} AND status = 'pending' AND expires_at > $4 RETURNING ${COLUMNS}`,
    [id, accountId, decision, now.toISOString()],
  );
  if (res.rows[0]) return approvalOf(res.rows[0], now);
  const known = await q.query(`SELECT 1 FROM x402_approvals WHERE ${OWN}`, [id, accountId]);
  return known.rows.length > 0 ? "closed" : null;
}

/** Takes back a request whose notice was not sent: the agent was told no, so none waits. */
export async function dropApproval(q: Queryable, tokenHash: string): Promise<void> {
  await q.query("DELETE FROM x402_approvals WHERE token_hash = $1 AND status = 'pending'", [
    tokenHash,
  ]);
}

const USABLE = `id = $1 AND key_id = $2 AND terms_hash = $3 AND status = 'approved'
  AND used_at IS NULL AND decided_at > $4`;

/** Whether the key holds an unused, unexpired yes for exactly these terms. */
export async function approvalUsable(
  q: Queryable,
  keyId: string,
  id: string,
  termsHash: string,
  now: Date,
): Promise<boolean> {
  const res = await q.query(`SELECT 1 FROM x402_approvals WHERE ${USABLE}`, [
    id,
    keyId,
    termsHash,
    new Date(now.getTime() - APPROVAL_USE_SECONDS * 1000).toISOString(),
  ]);
  return res.rows.length > 0;
}

/** Uses the approval; false when it was used, or became unusable, meanwhile. */
export async function consumeApproval(
  q: Queryable,
  keyId: string,
  id: string,
  termsHash: string,
  now: Date,
): Promise<boolean> {
  const res = await q.query(`UPDATE x402_approvals SET used_at = $5 WHERE ${USABLE} RETURNING id`, [
    id,
    keyId,
    termsHash,
    new Date(now.getTime() - APPROVAL_USE_SECONDS * 1000).toISOString(),
    now.toISOString(),
  ]);
  return res.rows.length > 0;
}
