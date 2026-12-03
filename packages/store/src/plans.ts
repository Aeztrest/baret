import { z } from "zod";
import type { Queryable } from "./sql.js";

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

export async function listPlans(q: Queryable): Promise<PlanRow[]> {
  const { rows } = await q.query(
    "SELECT name, monthly_checks, per_minute, threat_feed FROM plans ORDER BY monthly_checks NULLS LAST, name",
  );
  return z.array(planRow).parse(rows);
}
