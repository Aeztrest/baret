import { z } from "zod";
import type { Queryable } from "./sql.js";
import { MAX_USAGE_DAYS, utcDay } from "./usage.js";

/**
 * What an account's own keys did (TF.25): the dashboard's reads. Every query starts from the
 * account's id, so a key of another account cannot be reached by naming it.
 *
 * Amounts are what Baret allowed (the x402 ledger, ADR-0023), not what settled on chain.
 */
const units = z.string().regex(/^\d+$/);
const count = z.number().int().nonnegative();

export interface KeyActivity {
  keyId: string;
  /** The newest check; null when the key made none, or only before migration 18. */
  lastCheckAt: Date | null;
  /** The UTC day of the newest check. */
  lastCheckDay: string | null;
  checksToday: number;
  checksMonth: number;
  checks30d: number;
  /** Null: no check of the window had its outcome counted (they were before migration 18). */
  cautions30d: number | null;
  blocked30d: number | null;
}

const activityRow = z.object({
  key_id: z.string(),
  last_at: z.coerce.date().nullable(),
  last_day: z.string().nullable(),
  today: count,
  month: count,
  days30: count,
  cautions: count.nullable(),
  blocks: count.nullable(),
});

export async function accountActivity(
  q: Queryable,
  accountId: string,
  now: Date,
): Promise<KeyActivity[]> {
  const today = utcDay(now);
  const { rows } = await q.query(
    `SELECT k.id::text AS key_id,
            max(u.last_at) AS last_at,
            to_char(max(u.day), 'YYYY-MM-DD') AS last_day,
            coalesce(sum(u.checks) FILTER (WHERE u.day = $2::date), 0)::int AS today,
            coalesce(sum(u.checks) FILTER (WHERE u.day >= $3::date), 0)::int AS month,
            coalesce(sum(u.checks) FILTER (WHERE u.day > $2::date - 30), 0)::int AS days30,
            (sum(u.cautions) FILTER (WHERE u.day > $2::date - 30))::int AS cautions,
            (sum(u.blocks) FILTER (WHERE u.day > $2::date - 30))::int AS blocks
     FROM api_keys k LEFT JOIN usage_daily u ON u.key_id = k.id AND u.day <= $2::date
     WHERE k.account_id = $1 GROUP BY k.id, k.created_at ORDER BY k.created_at`,
    [accountId, today, `${today.slice(0, 7)}-01`],
  );
  return z
    .array(activityRow)
    .parse(rows)
    .map((r) => ({
      keyId: r.key_id,
      lastCheckAt: r.last_at,
      lastCheckDay: r.last_day,
      checksToday: r.today,
      checksMonth: r.month,
      checks30d: r.days30,
      cautions30d: r.cautions,
      blocked30d: r.blocks,
    }));
}

/** One key's allowed payments in one asset, over the windows its caps use (rolling). */
export interface KeySpending {
  keyId: string;
  chain: string;
  asset: string;
  hour: string;
  day: string;
  days30: string;
  payments30d: number;
}

const spendingRow = z.object({
  key_id: z.string(),
  chain: z.string(),
  asset: z.string(),
  hour: units,
  day: units,
  days30: units,
  payments: count,
});

export async function accountSpending(
  q: Queryable,
  accountId: string,
  now: Date,
): Promise<KeySpending[]> {
  const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000).toISOString();
  // Grouped without case, as the caps compare assets (ledgerView's callers).
  const { rows } = await q.query(
    `SELECT l.key_id::text AS key_id, l.chain, min(l.asset) AS asset,
            coalesce(sum(l.amount) FILTER (WHERE l.recorded_at > $3), 0)::text AS hour,
            coalesce(sum(l.amount) FILTER (WHERE l.recorded_at > $4), 0)::text AS day,
            sum(l.amount)::text AS days30, count(*)::int AS payments
     FROM x402_ledger l JOIN api_keys k ON k.id = l.key_id
     WHERE k.account_id = $1 AND l.recorded_at <= $2 AND l.recorded_at > $5
     GROUP BY l.key_id, l.chain, lower(l.asset) ORDER BY l.key_id, l.chain, lower(l.asset)`,
    [accountId, now.toISOString(), ago(3600), ago(86_400), ago(30 * 86_400)],
  );
  return z
    .array(spendingRow)
    .parse(rows)
    .map((r) => ({
      keyId: r.key_id,
      chain: r.chain,
      asset: r.asset,
      hour: r.hour,
      day: r.day,
      days30: r.days30,
      payments30d: r.payments,
    }));
}

/** One key's allowed payments in one asset on one UTC day. */
export interface DaySpending {
  day: string;
  keyId: string;
  chain: string;
  asset: string;
  amount: string;
  payments: number;
}

const dayRow = z.object({
  day: z.string(),
  key_id: z.string(),
  chain: z.string(),
  asset: z.string(),
  amount: units,
  payments: count,
});

/** The last `days` UTC days up to `now` (today included), newest first. */
export async function accountSpendingByDay(
  q: Queryable,
  accountId: string,
  days: number,
  now: Date,
): Promise<DaySpending[]> {
  if (!Number.isInteger(days) || days < 1 || days > MAX_USAGE_DAYS) {
    throw new RangeError(`days must be 1..${MAX_USAGE_DAYS}`);
  }
  const from = new Date(Date.parse(`${utcDay(now)}T00:00:00Z`) - (days - 1) * 86_400_000);
  const { rows } = await q.query(
    `SELECT to_char(l.recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
            l.key_id::text AS key_id, l.chain, min(l.asset) AS asset,
            sum(l.amount)::text AS amount, count(*)::int AS payments
     FROM x402_ledger l JOIN api_keys k ON k.id = l.key_id
     WHERE k.account_id = $1 AND l.recorded_at >= $2 AND l.recorded_at <= $3
     GROUP BY 1, l.key_id, l.chain, lower(l.asset) ORDER BY 1 DESC, 2, 3, 4`,
    [accountId, from.toISOString(), now.toISOString()],
  );
  return z
    .array(dayRow)
    .parse(rows)
    .map((r) => ({
      day: r.day,
      keyId: r.key_id,
      chain: r.chain,
      asset: r.asset,
      amount: r.amount,
      payments: r.payments,
    }));
}

/** One payment Baret allowed, as its owner sees it. */
export interface AccountPayment {
  id: string;
  keyId: string;
  chain: string;
  asset: string;
  payTo: string;
  amount: string;
  origin: string;
  decision: "safe" | "caution";
  at: Date;
}

export const MAX_PAYMENTS_PAGE = 100;

const paymentRow = z.object({
  id: z.string(),
  key_id: z.string(),
  chain: z.string(),
  asset: z.string(),
  pay_to: z.string(),
  amount: units,
  origin: z.string(),
  decision: z.enum(["safe", "caution"]),
  recorded_at: z.coerce.date(),
});

/** Newest first; `before` is the id of the last payment of the page before. */
export async function accountPayments(
  q: Queryable,
  accountId: string,
  page: { keyId?: string | undefined; before?: string | undefined; limit: number },
): Promise<{ payments: AccountPayment[]; next: string | null }> {
  if (!Number.isInteger(page.limit) || page.limit < 1 || page.limit > MAX_PAYMENTS_PAGE) {
    throw new RangeError(`limit must be 1..${MAX_PAYMENTS_PAGE}`);
  }
  const { rows } = await q.query(
    `SELECT l.id::text AS id, l.key_id::text AS key_id, l.chain, l.asset, l.pay_to,
            l.amount::text AS amount, l.origin, l.decision, l.recorded_at
     FROM x402_ledger l JOIN api_keys k ON k.id = l.key_id
     WHERE k.account_id = $1 AND ($2::uuid IS NULL OR l.key_id = $2::uuid)
       AND ($3::bigint IS NULL OR l.id < $3::bigint)
     ORDER BY l.id DESC LIMIT $4`,
    [accountId, page.keyId ?? null, page.before ?? null, page.limit + 1],
  );
  const found = z.array(paymentRow).parse(rows);
  const payments = found.slice(0, page.limit).map((r) => ({
    id: r.id,
    keyId: r.key_id,
    chain: r.chain,
    asset: r.asset,
    payTo: r.pay_to,
    amount: r.amount,
    origin: r.origin,
    decision: r.decision,
    at: r.recorded_at,
  }));
  return { payments, next: found.length > page.limit ? (payments.at(-1)?.id ?? null) : null };
}

/** The account's newest payment: the page reads payments again only when it changes. */
export async function latestPaymentId(q: Queryable, accountId: string): Promise<string | null> {
  const { rows } = await q.query(
    `SELECT max(l.id)::text AS id FROM x402_ledger l JOIN api_keys k ON k.id = l.key_id
     WHERE k.account_id = $1`,
    [accountId],
  );
  return z.object({ id: z.string().nullable() }).parse(rows[0]).id;
}

/** The policies bound to the account's live keys (ADR-0024), as stored. */
export async function accountPolicies(
  q: Queryable,
  accountId: string,
): Promise<{ keyId: string; chain: string; policy: unknown }[]> {
  const { rows } = await q.query(
    `SELECT p.key_id::text AS key_id, p.chain, p.policy
     FROM api_key_policies p JOIN api_keys k ON k.id = p.key_id
     WHERE k.account_id = $1 AND k.revoked_at IS NULL ORDER BY p.key_id, p.chain`,
    [accountId],
  );
  return z
    .array(z.object({ key_id: z.string(), chain: z.string(), policy: z.unknown() }))
    .parse(rows)
    .map((r) => ({ keyId: r.key_id, chain: r.chain, policy: r.policy }));
}
