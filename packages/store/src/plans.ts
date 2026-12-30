import { z } from "zod";
import type { Queryable } from "./sql.js";
import { utcDay } from "./usage.js";

/**
 * Plans are data (TP.7): a name, the verdicts it allows per UTC calendar month and the
 * requests a key on it may make per minute (TP.7a). Null: no limit.
 */
export const planRow = z.object({
  name: z.string(),
  monthly_checks: z.number().int().positive().nullable(),
  per_minute: z.number().int().positive().nullable(),
  /** Whether a key on the plan may read the threat feed (TP.12). */
  threat_feed: z.boolean(),
});
export type PlanRow = z.infer<typeof planRow>;

/** An account's plan and what its keys, revoked ones included, used of it this month (TP.7b). */
export async function accountPlan(
  q: Queryable,
  accountId: string,
  now: Date,
): Promise<PlanRow & { used: number }> {
  const { rows } = await q.query(
    `SELECT p.name, p.monthly_checks, p.per_minute, p.threat_feed,
            (SELECT coalesce(sum(u.checks), 0)::int
             FROM usage_daily u JOIN api_keys k ON k.id = u.key_id
             WHERE k.account_id = a.id AND u.day >= $2::date AND u.day <= $3::date) AS used
     FROM accounts a JOIN plans p ON p.name = a.plan WHERE a.id = $1`,
    [accountId, `${utcDay(now).slice(0, 7)}-01`, utcDay(now)],
  );
  return planRow.extend({ used: z.number().int().nonnegative() }).parse(rows[0]);
}

export async function listPlans(q: Queryable): Promise<PlanRow[]> {
  const { rows } = await q.query(
    "SELECT name, monthly_checks, per_minute, threat_feed FROM plans ORDER BY monthly_checks NULLS LAST, name",
  );
  return z.array(planRow).parse(rows);
}
