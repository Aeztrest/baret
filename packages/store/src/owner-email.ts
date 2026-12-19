import { z } from "zod";
import type { Queryable } from "./sql.js";

/**
 * Where an account's owner is asked to approve x402 payments (TB.24g-2). The address is
 * set only through a link sent to it, so an account cannot point approval mail at
 * someone else's inbox. Only the SHA-256 of the link's token is kept.
 */

/** Confirmation links one account may ask for in an hour. */
export const MAX_EMAIL_CONFIRMATIONS_PER_HOUR = 5;
/** How long a confirmation link works. */
export const EMAIL_CONFIRM_SECONDS = 86_400;

export class EmailConfirmLimitError extends Error {
  override name = "EmailConfirmLimitError";
}

/** Opens a confirmation of `email` for the account; throws when too many were asked for. */
export async function requestEmailConfirmation(
  q: Queryable,
  c: { accountId: string; email: string; tokenHash: string; now: Date },
): Promise<{ expiresAt: Date }> {
  const recent = await q.query(
    `SELECT count(*)::int AS n FROM email_confirmations
     WHERE account_id = $1 AND created_at > $2`,
    [c.accountId, new Date(c.now.getTime() - 3_600_000).toISOString()],
  );
  if (z.object({ n: z.number() }).parse(recent.rows[0]).n >= MAX_EMAIL_CONFIRMATIONS_PER_HOUR) {
    throw new EmailConfirmLimitError(
      `${MAX_EMAIL_CONFIRMATIONS_PER_HOUR} confirmations were sent in the last hour`,
    );
  }
  const expiresAt = new Date(c.now.getTime() + EMAIL_CONFIRM_SECONDS * 1000);
  await q.query(
    `INSERT INTO email_confirmations (token_hash, account_id, email, created_at, expires_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [c.tokenHash, c.accountId, c.email, c.now.toISOString(), expiresAt.toISOString()],
  );
  return { expiresAt };
}

/**
 * Takes back a link whose e-mail was not sent: nobody holds its token, and it must not
 * count against the hourly limit.
 */
export async function dropEmailConfirmation(q: Queryable, tokenHash: string): Promise<void> {
  await q.query("DELETE FROM email_confirmations WHERE token_hash = $1 AND used_at IS NULL", [
    tokenHash,
  ]);
}

/**
 * Uses a confirmation link: the account's approval address becomes the one the link was
 * sent to. Null when the link is unknown, used or expired. One statement, so a link
 * cannot be used twice by two requests at once.
 */
export async function confirmEmail(
  q: Queryable,
  tokenHash: string,
  now: Date,
): Promise<{ email: string } | null> {
  const res = await q.query(
    `WITH c AS (
       UPDATE email_confirmations SET used_at = $2
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > $2
       RETURNING account_id, email
     )
     UPDATE accounts a SET approval_email = c.email FROM c
     WHERE a.id = c.account_id RETURNING c.email AS email`,
    [tokenHash, now.toISOString()],
  );
  return res.rows[0] ? z.object({ email: z.string() }).parse(res.rows[0]) : null;
}

/** The account's confirmed approval address, or null. */
export async function approvalEmail(q: Queryable, accountId: string): Promise<string | null> {
  const res = await q.query("SELECT approval_email FROM accounts WHERE id = $1", [accountId]);
  return z
    .object({ approval_email: z.string().nullable() })
    .parse(res.rows[0] ?? { approval_email: null }).approval_email;
}

export async function clearApprovalEmail(q: Queryable, accountId: string): Promise<void> {
  await q.query("UPDATE accounts SET approval_email = NULL WHERE id = $1", [accountId]);
}

/** The confirmed approval address of the account that owns a key; null for none. */
export async function keyOwnerEmail(q: Queryable, keyId: string): Promise<string | null> {
  const res = await q.query(
    `SELECT a.approval_email FROM api_keys k JOIN accounts a ON a.id = k.account_id
     WHERE k.id = $1`,
    [keyId],
  );
  return res.rows[0]
    ? z.object({ approval_email: z.string().nullable() }).parse(res.rows[0]).approval_email
    : null;
}
