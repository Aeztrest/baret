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
  /** Left out: the check is counted and its outcome is not. */
  decision?: "safe" | "caution" | "blocked",
): Promise<void> {
  await q.query(
    `INSERT INTO usage_daily (key_id, chain, day, checks, cautions, blocks, last_at)
     VALUES ($1, $2, $3, 1, $4, $5, $6)
     ON CONFLICT (key_id, day, chain) DO UPDATE SET
       checks = usage_daily.checks + 1,
       cautions = coalesce(usage_daily.cautions + EXCLUDED.cautions, usage_daily.cautions, EXCLUDED.cautions),
       blocks = coalesce(usage_daily.blocks + EXCLUDED.blocks, usage_daily.blocks, EXCLUDED.blocks),
       last_at = greatest(usage_daily.last_at, EXCLUDED.last_at)`,
    [
      keyId,
      chain,
      utcDay(at),
      decision ? Number(decision === "caution") : null,
      decision ? Number(decision === "blocked") : null,
      at.toISOString(),
    ],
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

/** Verdicts counted for one key in the UTC calendar month of `now`; the limit is `quotaUsage`. */
export async function monthUsage(q: Queryable, keyId: string, now: Date): Promise<number> {
  const first = `${utcDay(now).slice(0, 7)}-01`;
  const { rows } = await q.query(
    `SELECT coalesce(sum(checks), 0)::int AS used FROM usage_daily
     WHERE key_id = $1 AND day >= $2::date AND day <= $3::date`,
    [keyId, first, utcDay(now)],
  );
  return z.object({ used: z.number().int().nonnegative() }).parse(rows[0]).used;
}

/**
 * What counts against the key's plan this UTC calendar month (TP.7b): the checks of every key
 * of its account. Revoked keys count too, or a new key would be a new quota.
 */
export async function quotaUsage(q: Queryable, keyId: string, now: Date): Promise<number> {
  const first = `${utcDay(now).slice(0, 7)}-01`;
  const { rows } = await q.query(
    `SELECT coalesce(sum(u.checks), 0)::int AS used
     FROM api_keys me
     JOIN api_keys k ON k.id = me.id OR k.account_id = me.account_id
     JOIN usage_daily u ON u.key_id = k.id
     WHERE me.id = $1 AND u.day >= $2::date AND u.day <= $3::date`,
    [keyId, first, utcDay(now)],
  );
  return z.object({ used: z.number().int().nonnegative() }).parse(rows[0]).used;
}

/** Data routes metered apart from checks (TP.8b, migration 9). */
export const LOOKUP_ROUTES = ["reputation", "threats", "threats_stats"] as const;
export type LookupRoute = (typeof LOOKUP_ROUTES)[number];

export const lookupRow = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  route: z.enum(LOOKUP_ROUTES),
  lookups: z.number().int().positive(),
});
export type LookupRow = z.infer<typeof lookupRow>;

export async function countLookup(
  q: Queryable,
  keyId: string,
  route: LookupRoute,
  at: Date,
): Promise<void> {
  await q.query(
    `INSERT INTO lookup_daily (key_id, route, day, lookups) VALUES ($1, $2, $3, 1)
     ON CONFLICT (key_id, day, route) DO UPDATE SET lookups = lookup_daily.lookups + 1`,
    [keyId, route, utcDay(at)],
  );
}

/** Data reads of the last `days` UTC days up to `now`, newest first. */
export async function lookupsOf(
  q: Queryable,
  keyId: string,
  days: number,
  now: Date,
): Promise<LookupRow[]> {
  if (!Number.isInteger(days) || days < 1 || days > MAX_USAGE_DAYS) {
    throw new RangeError(`days must be 1..${MAX_USAGE_DAYS}`);
  }
  const { rows } = await q.query(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, route, lookups FROM lookup_daily
     WHERE key_id = $1 AND day > $2::date - $3::int AND day <= $2::date
     ORDER BY day DESC, route`,
    [keyId, utcDay(now), days],
  );
  return z.array(lookupRow).parse(rows);
}
