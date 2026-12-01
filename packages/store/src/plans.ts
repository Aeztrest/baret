import { z } from "zod";
import type { Queryable } from "./sql.js";

/** Plans are data (TP.7): a name and the verdicts it allows per UTC calendar month. */
export const planRow = z.object({
  name: z.string(),
  monthly_checks: z.number().int().positive().nullable(),
});
export type PlanRow = z.infer<typeof planRow>;

export async function listPlans(q: Queryable): Promise<PlanRow[]> {
  const { rows } = await q.query(
    "SELECT name, monthly_checks FROM plans ORDER BY monthly_checks NULLS LAST, name",
  );
  return z.array(planRow).parse(rows);
}
