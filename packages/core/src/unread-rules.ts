import type { FindingDraft } from "./adapters.js";
import type { GuardPolicy } from "./policy.js";

/**
 * Rules an owner can set that need a source a family does not have (a reputation provider, an
 * identity provider). A rule that is set and cannot be read must block, not be ignored: the
 * owner would otherwise believe a check ran. Adapters without those sources add these.
 */
export function unreadRuleFindings(
  policy: GuardPolicy,
  /** Whether the request pays or grants something to another account. */
  hasCounterparty: boolean,
): FindingDraft[] {
  if (!hasCounterparty) return [];
  const p = policy.core;
  const out: FindingDraft[] = [];
  if (p.minReputationTrust !== "new") {
    out.push({
      code: "REPUTATION_DATA_UNAVAILABLE",
      values: {},
      details: { sources: ["reputation-provider"] },
      rule: "core.minReputationTrust",
    });
  }
  const c = p.compliance;
  if (c.required || c.allowedCountries.length > 0 || c.minTier !== null) {
    out.push({
      code: "COMPLIANCE_DATA_UNAVAILABLE",
      values: {},
      rule: c.required
        ? "core.compliance.required"
        : c.allowedCountries.length > 0
          ? "core.compliance.allowedCountries"
          : "core.compliance.minTier",
    });
  }
  return out;
}

/** `core.maxFee`: the most the request can cost in fees, in the native asset's base units. */
export function feeFindings(policy: GuardPolicy, fee: bigint): FindingDraft[] {
  const max = policy.core.maxFee;
  if (max === null || fee <= BigInt(max)) return [];
  return [
    {
      code: "EXCESSIVE_FEE",
      values: { actual: fee.toString(), limit: max },
      details: { unit: "native-base-units" },
      rule: "core.maxFee",
    },
  ];
}
