import type { FindingDraft } from "./adapters.js";
import { parseCaip10 } from "./ids.js";
import type { GuardPolicy } from "./policy.js";

/** One x402 payment, as the family adapter reads it, for the owner's merchant pins. */
export interface PinnedPayment {
  /** Origin of the site that answered 402 (scheme, host, port). */
  origin: string;
  /** Whether a pinned site URL has that origin (core has no URL parser of its own). */
  sameOrigin(pinned: string): boolean;
  /** CAIP-2 network the payment is on. */
  network: string;
  /** The payee in the family's native form. */
  payTo: string;
  /** CAIP-19 asset paid. */
  asset: string;
  /** The larger of what the 402 asked and what actually leaves, in base units. */
  amount: bigint;
  symbol: string;
  format(v: bigint): string;
  /** Address equality in the family's rules (EVM: case-insensitive; NEAR: exact). */
  samePayee(a: string, b: string): boolean;
  sameAsset(a: string, b: string): boolean;
}

/**
 * The owner's pins for one merchant: who may be paid and how much at most (TB.3).
 *
 * A hostile or hacked server names its own `payTo` and price, and its 402 agrees with the
 * signed authorization, so the mismatch checks see nothing. A pin is the owner's own word
 * on both. A merchant with no pin for this network has no allowed payee here: blocked.
 */
export function merchantPinFindings(policy: GuardPolicy, p: PinnedPayment): FindingDraft[] {
  const merchant = policy.core.x402.merchants.find((m) => p.sameOrigin(m.origin));
  if (!merchant) return [];
  const out: FindingDraft[] = [];
  const payees = merchant.payTo
    .map(parseCaip10)
    .filter((a) => a !== null && a.chain === p.network)
    .map((a) => a?.address as string);
  if (!payees.some((a) => p.samePayee(a, p.payTo))) {
    out.push({
      code: "X402_PAYEE_NOT_PINNED",
      values: { origin: p.origin, recipient: p.payTo },
      details: { pinned: payees },
      rule: "core.x402.merchants",
    });
  }
  const price = merchant.maxPrice.find((m) => p.sameAsset(m.asset, p.asset));
  if (price && p.amount > BigInt(price.max)) {
    out.push({
      code: "X402_PRICE_ABOVE_PINNED",
      values: {
        origin: p.origin,
        actual: p.format(p.amount),
        limit: p.format(BigInt(price.max)),
        asset: p.symbol,
      },
      rule: "core.x402.merchants",
    });
  }
  return out;
}
