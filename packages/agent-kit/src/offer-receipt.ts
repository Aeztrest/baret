import {
  type Binding,
  type BindingDeps,
  checkSignedOffer,
  type OfferTerms,
  offerPayload,
  type Signed,
  sameAddress,
  signedOfferFor,
} from "@baret/chain-evm/offer-receipt";

/**
 * The payer's half of x402 `offer-receipt`: the checks are `@baret/chain-evm/offer-receipt`'s,
 * shared with the API; this file reads the entry being paid.
 */

export {
  type Binding,
  type BindingDeps,
  checkReceipt,
  OfferRejected,
  type ReceiptCheck,
  type SignedReceiptRaw,
  signedReceiptOf,
} from "@baret/chain-evm/offer-receipt";

export type OfferCheck =
  /** The seller signs no offers. */
  | { status: "none" }
  /** Signed in a format this client does not verify yet. */
  | { status: "unchecked"; format: string }
  | { status: "verified"; signer: string; binding: Binding };

/** The entry's terms as its seller signs them. */
function termsOf(accept: Record<string, unknown>, network: string): OfferTerms {
  return {
    scheme: String(accept.scheme),
    // A v1 name is converted to CAIP-2 by the seller, per the spec; some do not.
    network: (n) => n === network || n === accept.network,
    asset: (a) => sameAddress(a, String(accept.asset)),
    payTo: String(accept.payTo),
    amount: String(accept.amount ?? accept.maxAmountRequired ?? ""),
  };
}

/**
 * Checks the seller's signed offer for the entry about to be paid. `signed` is that offer
 * as sent, for Baret to check itself; null when it is one Baret cannot read (another
 * format, or a v1 network name only this side knows). Throws OfferRejected when the seller signs offers but
 * this entry's is missing, forged, foreign or expired.
 */
export async function checkOffer(
  extensions: unknown,
  accept: Record<string, unknown>,
  /** The entry's network as CAIP-2. */
  network: string,
  url: string,
  now: number,
  deps: BindingDeps,
): Promise<{ check: OfferCheck; signed: Signed | null }> {
  const terms = termsOf(accept, network);
  const signed = signedOfferFor(extensions, terms);
  if (!signed) return { check: { status: "none" }, signed };
  if (signed.format !== "eip712" && signed.format !== "jws") {
    return { check: { status: "unchecked", format: signed.format }, signed: null };
  }
  const v = await checkSignedOffer(signed, terms, url, now, deps);
  return {
    check: { status: "verified", ...v },
    signed: offerPayload(signed)?.network === network ? signed : null,
  };
}
