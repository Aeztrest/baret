import { z } from "zod";
import type { Queryable } from "./sql.js";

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
}

const DAY_SECONDS = 86_400;

const spentRow = z.object({
  asset: z.string(),
  amount: z.string().regex(/^\d+$/),
  timestamp: z.number().int().nonnegative(),
});

export async function recordPayment(q: Queryable, e: LedgerEntry): Promise<void> {
  await q.query(
    `INSERT INTO x402_ledger
       (key_id, chain, asset, pay_to, amount, origin, payment_hash, request_id, decision, recorded_at)
     VALUES ($1, $2, $3, lower($4), $5::numeric, $6, $7, $8, $9, $10)
     ON CONFLICT (key_id, payment_hash) DO NOTHING`,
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
}

export async function ledgerView(
  q: Queryable,
  keyId: string,
  payee: { chain: string; payTo: string; origin: string },
  now: Date,
): Promise<LedgerView> {
  const since = new Date(now.getTime() - DAY_SECONDS * 1000).toISOString();
  const [spent, paid, payees] = await Promise.all([
    q.query(
      `SELECT asset, amount::text AS amount, extract(epoch FROM recorded_at)::int AS timestamp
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
  };
}
