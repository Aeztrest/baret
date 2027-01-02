import { z } from "zod";
import { type GuardPolicy, guardPolicySchema, POLICY_FIELDS, type PolicyField } from "./policy.js";
import { POLICY_TEMPLATES } from "./policy-templates.js";

/**
 * Single rules changed on top of a template (ADR-0040), named as a verdict's `firedRules`
 * names them: `{ "core.maxLossPercent": 25, "evm.blockPermit": false }`. A list is replaced
 * whole, never merged: in some of them "empty" means "any".
 */
export type PolicyChanges = Partial<Record<PolicyField, unknown>>;

/** A copy of the policy with the changes set. The caller validates the result. */
function withChanges(policy: GuardPolicy, changes: PolicyChanges): unknown {
  const next = JSON.parse(JSON.stringify(policy)) as Record<string, unknown>;
  for (const [field, value] of Object.entries(changes)) {
    const path = field.split(".");
    const leaf = path.pop() as string;
    let at = next;
    for (const key of path) at = at[key] as Record<string, unknown>;
    at[leaf] = value;
  }
  return next;
}

/** Throws a ZodError for a value its rule does not take. */
export function applyPolicyChanges(policy: GuardPolicy, changes: PolicyChanges): GuardPolicy {
  return guardPolicySchema.parse(withChanges(policy, changes));
}

/** Whether a value fits its rule does not depend on the template, so it is checked here once. */
export const policyChangesSchema = z
  .partialRecord(z.enum(POLICY_FIELDS), z.unknown())
  .superRefine((changes, ctx) => {
    const result = guardPolicySchema.safeParse(withChanges(POLICY_TEMPLATES.balanced, changes));
    for (const issue of result.error?.issues ?? []) {
      ctx.addIssue({ code: "custom", message: `${issue.path.join(".")}: ${issue.message}` });
    }
  });
