import { z } from "zod";
import type { Queryable } from "./sql.js";

/** Usage metering (TP.4): checks per managed key, chain and UTC day. */
export const usageRow = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  chain: z.string(),
  checks: z.number().int().positive(),
});
export type UsageRow = z.infer<typeof usageRow>;

export const MAX_USAGE_DAYS = 90;

/** The UTC day of an instant, as Postgres `date` text. */
export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

export async function countCheck(
  q: Queryable,
  keyId: string,
  chain: string,
  at: Date,
): Promise<void> {
  await q.query(
    `INSERT INTO usage_daily (key_id, chain, day, checks) VALUES ($1, $2, $3, 1)
     ON CONFLICT (key_id, day, chain) DO UPDATE SET checks = usage_daily.checks + 1`,
    [keyId, chain, utcDay(at)],
  );
}

/** The last `days` UTC days up to `now` (today included), newest first. */
export async function usageOf(
  q: Queryable,
  keyId: string,
  days: number,
  now: Date,
): Promise<UsageRow[]> {
  if (!Number.isInteger(days) || days < 1 || days > MAX_USAGE_DAYS) {
    throw new RangeError(`days must be 1..${MAX_USAGE_DAYS}`);
  }
  const { rows } = await q.query(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, chain, checks FROM usage_daily
     WHERE key_id = $1 AND day > $2::date - $3::int AND day <= $2::date
     ORDER BY day DESC, chain`,
    [keyId, utcDay(now), days],
  );
  return z.array(usageRow).parse(rows);
}

/** The first instant of the next UTC calendar month: when a monthly quota resets. */
export function nextMonthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

/** Verdicts counted for a key in the UTC calendar month of `now` (TP.7). */
export async function monthUsage(q: Queryable, keyId: string, now: Date): Promise<number> {
  const first = `${utcDay(now).slice(0, 7)}-01`;
  const { rows } = await q.query(
    `SELECT coalesce(sum(checks), 0)::int AS used FROM usage_daily
     WHERE key_id = $1 AND day >= $2::date AND day <= $3::date`,
    [keyId, first, utcDay(now)],
  );
  return z.object({ used: z.number().int().nonnegative() }).parse(rows[0]).used;
}
