import type { FindingCode } from "./findings.js";

/**
 * The attack taxonomy of the threat feed (TP.12, docs/architecture/api.md §7). A finding is a
 * threat indicator only when its code is listed here, and only the value named by `keys` is
 * the indicator: in APPROVAL_TO_WALLET the `spender` is the attacker, while its `contract` is
 * the victim's token and must never be listed.
 *
 * Codes left out are left out on purpose: they flag a risky shape that honest transactions
 * also have (an unlimited approval to a DEX router, an NFT operator for a marketplace, an
 * ownership transfer), or a policy threshold, or missing data. Precision over recall: a feed
 * that lists Uniswap's router as a threat is worth nothing.
 *
 * `curated`: the code comes from a list someone reviewed (a blocklist, a reputation registry,
 * a confirmed report), so one sighting is enough for high confidence.
 */
export const THREAT_CLASSES = [
  "blocklisted",
  "reported",
  "address-poisoning",
  "allowance-phishing",
  "drainer",
  "delegation-phishing",
  "payment-redirect",
  "scam-token",
] as const;
export type ThreatClass = (typeof THREAT_CLASSES)[number];

export interface ThreatIndicatorSpec {
  class: ThreatClass;
  /** The finding value keys that hold the indicator (an address or a contract). */
  keys: readonly string[];
  curated: boolean;
}

export const THREAT_INDICATORS = {
  KNOWN_MALICIOUS_ADDRESS: { class: "blocklisted", keys: ["address"], curated: true },
  COUNTERPARTY_REPORTED: { class: "reported", keys: ["address"], curated: true },
  RISKY_CONTRACT_INTERACTION: { class: "reported", keys: ["contract"], curated: true },
  LOOKALIKE_ADDRESS: { class: "address-poisoning", keys: ["address"], curated: false },
  APPROVAL_TO_WALLET: { class: "allowance-phishing", keys: ["spender"], curated: false },
  VALUE_KEPT_BY_UNKNOWN_CONTRACT: { class: "drainer", keys: ["contract"], curated: false },
  ACCOUNT_CODE_DELEGATION: { class: "delegation-phishing", keys: ["contract"], curated: false },
  X402_DESTINATION_MISMATCH: { class: "payment-redirect", keys: ["actual"], curated: false },
  INTENTS_RECIPIENT_MISMATCH: { class: "payment-redirect", keys: ["recipient"], curated: false },
  INTENTS_QUOTE_UNVERIFIED: { class: "payment-redirect", keys: ["address"], curated: false },
  TOKEN_LABEL_INSTRUCTIONS: { class: "scam-token", keys: ["contract"], curated: false },
} as const satisfies Partial<Record<FindingCode, ThreatIndicatorSpec>>;

export type ThreatCode = keyof typeof THREAT_INDICATORS;

export function threatClassOf(code: string): ThreatClass | null {
  return (THREAT_INDICATORS as Record<string, ThreatIndicatorSpec>)[code]?.class ?? null;
}

/** The codes of one or more classes. */
export function threatCodesOf(classes: readonly ThreatClass[]): ThreatCode[] {
  return (Object.keys(THREAT_INDICATORS) as ThreatCode[]).filter((c) =>
    classes.includes(THREAT_INDICATORS[c].class),
  );
}

/**
 * Confidence of one indicator, from what the feed can count: high when a curated code named
 * it or at least 3 distinct callers saw it; medium at 2; low at 1. Distinct callers are what
 * makes one caller's made-up transactions weigh little.
 */
export const THREAT_CONFIDENCE = { highCallers: 3, mediumCallers: 2 } as const;
export const CONFIDENCES = ["low", "medium", "high"] as const;
export type Confidence = (typeof CONFIDENCES)[number];
