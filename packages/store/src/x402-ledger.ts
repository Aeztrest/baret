import { z } from "zod";
import type { Queryable, Sql } from "./sql.js";

/** One x402 payment Baret allowed for a managed key (ADR-0023). */
export interface LedgerEntry {
  keyId: string;
  /** CAIP-2. */
  chain: string;
  /** CAIP-19. */
  asset: string;
  payTo: string;
  /** Base units, as asked by the 402. */
  amount: string;
  origin: string;
  /** SHA-256 of the request's chain and payload: a retry is one row. */
  paymentHash: string;
  requestId: string;
  decision: "safe" | "caution";
  at: Date;
}

/** What the ledger says before one payment is judged. */
export interface LedgerView {
  /** Payments of the last 24 hours, for the hourly and daily caps. */
  spent: { asset: string; amount: string; timestamp: number }[];
  /** Whether the key paid this payee on this network before. */
  paidBefore: boolean;
  /** The payees (lower-cased) the key paid at this origin on this network, ever (TB.24c). */
  originPayees: string[];
  /**
   * The key's newest ledger row when the view was read. `recordPayment` refuses with
   * "stale" when another payment was recorded since, so caps are never judged on a history
   * that misses one (TB.3d).
   */
  version: string;
}

/** recorded: counted now. known: this request was counted before. stale: judge it again. */
export type RecordOutcome = "recorded" | "known" | "stale";

const DAY_SECONDS = 86_400;

const spentRow = z.object({
  asset: z.string(),
  amount: z.string().regex(/^\d+$/),
  timestamp: z.number().int().nonnegative(),
});

const versionRow = z.object({ version: z.string() });

/** Newest ledger row of a key; rows of one key are written one at a time, so it only grows. */
async function versionOf(q: Queryable, keyId: string): Promise<string> {
  const { rows } = await q.query(
    "SELECT coalesce(max(id), 0)::text AS version FROM x402_ledger WHERE key_id = $1",
    [keyId],
  );
  return versionRow.parse(rows[0]).version;
}

/**
 * Counts one allowed payment. `seen` is the `version` of the view it was judged on; without
 * it (the ledger could not be read) the payment is counted unconditionally. The lock is per
 * key and held only for these statements, never during an analysis.
 */
export function recordPayment(sql: Sql, e: LedgerEntry, seen?: string): Promise<RecordOutcome> {
  return sql.transaction(async (q) => {
    await q.query("SELECT pg_advisory_xact_lock(hashtextextended('x402_ledger:' || $1, 0))", [
      e.keyId,
    ]);
    const known = await q.query(
      "SELECT 1 FROM x402_ledger WHERE key_id = $1 AND payment_hash = $2",
      [e.keyId, e.paymentHash],
    );
    if (known.rows.length > 0) return "known";
    if (seen !== undefined && (await versionOf(q, e.keyId)) !== seen) return "stale";
    await q.query(
      `INSERT INTO x402_ledger
         (key_id, chain, asset, pay_to, amount, origin, payment_hash, request_id, decision, recorded_at)
       VALUES ($1, $2, $3, lower($4), $5::numeric, $6, $7, $8, $9, $10)`,
      [
        e.keyId,
        e.chain,
        e.asset,
        e.payTo,
        e.amount,
        e.origin,
        e.paymentHash,
        e.requestId,
        e.decision,
        e.at.toISOString(),
      ],
    );
    return "recorded";
  });
}

/**
 * Claims the one alert a key gets per asset and 24 hours when its spending nears the daily
 * cap (TB.24g-4). False: already sent in this window.
 */
export async function claimCapAlert(
  q: Queryable,
  keyId: string,
  asset: string,
  now: Date,
): Promise<boolean> {
  const { rows } = await q.query(
    `INSERT INTO x402_cap_alerts (key_id, asset, sent_at) VALUES ($1, lower($2), $3)
     ON CONFLICT (key_id, asset) DO UPDATE SET sent_at = EXCLUDED.sent_at
       WHERE x402_cap_alerts.sent_at <= $4
     RETURNING 1`,
    [keyId, asset, now.toISOString(), new Date(now.getTime() - DAY_SECONDS * 1000).toISOString()],
  );
  return rows.length > 0;
}

/** Takes back a claim whose e-mail was not sent, so the next payment tries again. */
export async function releaseCapAlert(
  q: Queryable,
  keyId: string,
  asset: string,
  claimedAt: Date,
): Promise<void> {
  await q.query(
    "DELETE FROM x402_cap_alerts WHERE key_id = $1 AND asset = lower($2) AND sent_at = $3",
    [keyId, asset, claimedAt.toISOString()],
  );
}

export async function ledgerView(
  q: Queryable,
  keyId: string,
  payee: { chain: string; payTo: string; origin: string },
  now: Date,
): Promise<LedgerView> {
  // First: a payment recorded while the rest is read then makes the view stale, not wrong.
  const version = await versionOf(q, keyId);
  const since = new Date(now.getTime() - DAY_SECONDS * 1000).toISOString();
  const [spent, paid, payees] = await Promise.all([
    q.query(
      // floor: a cast alone rounds, which dates a payment up to half a second ahead, and
      // the caps leave out payments from the future.
      `SELECT asset, amount::text AS amount, floor(extract(epoch FROM recorded_at))::int AS timestamp
       FROM x402_ledger WHERE key_id = $1 AND recorded_at > $2 AND recorded_at <= $3
       ORDER BY recorded_at`,
      [keyId, since, now.toISOString()],
    ),
    q.query(
      `SELECT EXISTS (SELECT 1 FROM x402_ledger
         WHERE key_id = $1 AND chain = $2 AND pay_to = lower($3)) AS paid`,
      [keyId, payee.chain, payee.payTo],
    ),
    q.query(
      `SELECT DISTINCT pay_to FROM x402_ledger
       WHERE key_id = $1 AND chain = $2 AND origin = $3 AND recorded_at <= $4
       ORDER BY pay_to LIMIT 100`,
      [keyId, payee.chain, payee.origin, now.toISOString()],
    ),
  ]);
  return {
    spent: z.array(spentRow).parse(spent.rows),
    paidBefore: z.object({ paid: z.boolean() }).parse(paid.rows[0]).paid,
    originPayees: z
      .array(z.object({ pay_to: z.string() }))
      .parse(payees.rows)
      .map((r) => r.pay_to),
    version,
  };
}
