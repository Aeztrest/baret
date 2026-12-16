import {
  offerReceiptSigner,
  type SignedOfferPayload,
  type SignedReceiptPayload,
} from "@baret/chain-evm/wallet";

/**
 * x402 `offer-receipt` (specs/extensions/extension-offer-and-receipt.md, v0.6): a seller
 * may sign each entry of its 402 (an offer) and the settlement (a receipt). A signature
 * proves something only if its key is the site's, so every check here ends in key
 * binding: the signer is the offer's `payTo`, or the site lists it in
 * `/.well-known/did.json` or in the DNS record `_controllers.<host>`.
 *
 * Offers are checked before paying, and fail closed: a signed offer that does not verify,
 * is not the site's, has expired, or names other terms than the entry being paid means
 * the 402 is not the seller's own word. A seller that signs none of its offers is left
 * to the other checks. Receipts are checked after paying and only reported: the payment
 * has already happened. EIP-712 is verified; JWS is reported as not checked (TB.24b).
 */

export type Binding = "payTo" | "did:web" | "dns";

export type OfferCheck =
  /** The seller signs no offers. */
  | { status: "none" }
  /** Signed in a format this client does not verify yet. */
  | { status: "unchecked"; format: string }
  | { status: "verified"; signer: string; binding: Binding };

export type ReceiptCheck =
  | { status: "none" }
  | { status: "unchecked"; format: string }
  | { status: "verified"; signer: string; binding: Binding; transaction: string | null }
  | { status: "invalid"; reason: string };

export interface BindingDeps {
  fetch: typeof fetch;
  resolveTxt?: (name: string) => Promise<string[][]>;
}

/** An offer that must not be paid: the reason, for the caller's error. */
export class OfferRejected extends Error {}

interface Signed {
  format: string;
  signature: string;
  payload?: unknown;
}

/** How long a receipt's `issuedAt` may lie from the client's clock, in seconds. */
const RECEIPT_CLOCK_SKEW = 600;

/**
 * Checks the seller's signed offer for the entry about to be paid. Throws OfferRejected
 * when the seller signs offers but this entry's is missing, forged, foreign or expired.
 */
export async function checkOffer(
  extensions: unknown,
  accept: Record<string, unknown>,
  /** The entry's network as CAIP-2 (a v1 name is converted by the seller, per the spec). */
  network: string,
  url: string,
  now: number,
  deps: BindingDeps,
): Promise<OfferCheck> {
  const offers = infoOf(extensions)?.offers;
  if (!Array.isArray(offers) || offers.length === 0) return { status: "none" };

  const amount = String(accept.amount ?? accept.maxAmountRequired ?? "");
  const terms = offers
    .filter(isSigned)
    .map((o) => ({ o, p: offerPayload(o) }))
    .filter(
      ({ p }) =>
        p !== null &&
        p.scheme === accept.scheme &&
        (p.network === network || p.network === accept.network) &&
        sameAddress(p.asset, String(accept.asset)) &&
        sameAddress(p.payTo, String(accept.payTo)) &&
        p.amount === amount,
    );
  if (terms.length === 0) {
    throw new OfferRejected(
      "the seller signs its offers, but not the terms of the entry it would be paid by",
    );
  }
  const eip712 = terms.find(({ o }) => o.format === "eip712");
  if (!eip712) return { status: "unchecked", format: terms[0]?.o.format ?? "unknown" };
  const payload = eip712.p as SignedOfferPayload;

  if (payload.version !== 1) throw new OfferRejected(`signed offer version ${payload.version}`);
  if (payload.validUntil !== 0 && now > payload.validUntil) {
    throw new OfferRejected("the signed offer has expired");
  }
  const origin = new URL(url).origin;
  if (originOf(payload.resourceUrl) !== origin) {
    throw new OfferRejected(`the signed offer is for ${payload.resourceUrl}, not ${origin}`);
  }
  const signer = await offerReceiptSigner("offer", payload, eip712.o.signature);
  if (!signer) throw new OfferRejected("the offer's signature does not verify");
  const binding = await bindingOf(signer, payload.payTo, origin, deps);
  if (!binding) throw new OfferRejected(`the offer's key ${signer} is not shown to be ${origin}'s`);
  return { status: "verified", signer, binding };
}

/** Checks the seller's signed receipt in its settlement answer. Never throws. */
export async function checkReceipt(
  settlement: Record<string, unknown> | null,
  expected: { url: string; network: string; payer: string; payTo: string; now: number },
  deps: BindingDeps,
): Promise<ReceiptCheck> {
  const receipt = infoOf(settlement?.extensions)?.receipt;
  if (!isSigned(receipt)) return { status: "none" };
  if (receipt.format !== "eip712") return { status: "unchecked", format: receipt.format };
  const p = receiptPayload(receipt.payload);
  if (!p) return { status: "invalid", reason: "the receipt is not a receipt" };
  const origin = new URL(expected.url).origin;
  const wrong =
    p.version !== 1
      ? `receipt version ${p.version}`
      : originOf(p.resourceUrl) !== origin
        ? `the receipt is for ${p.resourceUrl}`
        : p.network !== expected.network
          ? `the receipt is for network ${p.network}`
          : !sameAddress(p.payer, expected.payer)
            ? `the receipt names payer ${p.payer}`
            : Math.abs(p.issuedAt - expected.now) > RECEIPT_CLOCK_SKEW
              ? "the receipt's issuedAt is far from now"
              : null;
  if (wrong) return { status: "invalid", reason: wrong };
  const signer = await offerReceiptSigner("receipt", p, receipt.signature);
  if (!signer) return { status: "invalid", reason: "the receipt's signature does not verify" };
  const binding = await bindingOf(signer, expected.payTo, origin, deps);
  if (!binding)
    return { status: "invalid", reason: `the receipt's key ${signer} is not the site's` };
  return {
    status: "verified",
    signer,
    binding,
    transaction: p.transaction === "" ? null : p.transaction,
  };
}

/**
 * Whether `signer` may speak for the site at `origin`: it is the payee, or the site's
 * DID document or DNS names it. A lookup that fails is not a yes.
 */
async function bindingOf(
  signer: string,
  payTo: string,
  origin: string,
  deps: BindingDeps,
): Promise<Binding | null> {
  if (sameAddress(signer, payTo)) return "payTo";
  const host = new URL(origin).hostname;
  if (await didWebLists(signer, origin, deps.fetch)) return "did:web";
  if (await dnsLists(signer, host, deps.resolveTxt ?? nodeResolveTxt)) return "dns";
  return null;
}

async function didWebLists(
  signer: string,
  origin: string,
  doFetch: typeof fetch,
): Promise<boolean> {
  try {
    const res = await doFetch(`${origin}/.well-known/did.json`, { redirect: "error" });
    if (!res.ok) return false;
    const doc = (await res.json()) as { verificationMethod?: unknown };
    if (!Array.isArray(doc.verificationMethod)) return false;
    return doc.verificationMethod.some((m: unknown) => {
      const v = m as { blockchainAccountId?: unknown; ethereumAddress?: unknown };
      const account = typeof v.blockchainAccountId === "string" ? v.blockchainAccountId : "";
      const fromAccount = /^eip155:\d+:(0x[0-9a-fA-F]{40})$/.exec(account)?.[1];
      const address = typeof v.ethereumAddress === "string" ? v.ethereumAddress : fromAccount;
      return address !== undefined && sameAddress(address, signer);
    });
  } catch {
    return false;
  }
}

async function dnsLists(
  signer: string,
  host: string,
  resolveTxt: (name: string) => Promise<string[][]>,
): Promise<boolean> {
  try {
    const records = await resolveTxt(`_controllers.${host}`);
    return records.some((chunks) => {
      const fields = chunks.join("").split(";");
      if (fields[0]?.trim() !== "v=1") return false;
      return fields.some((f) => {
        const m = /^controller=did:pkh:eip155:\d+:(0x[0-9a-fA-F]{40})$/.exec(f.trim());
        return m?.[1] !== undefined && sameAddress(m[1], signer);
      });
    });
  } catch {
    return false;
  }
}

/** Node's resolver, loaded only when a DNS lookup is needed (agent-kit also runs elsewhere). */
async function nodeResolveTxt(name: string): Promise<string[][]> {
  const dns = await import("node:dns/promises");
  return dns.resolveTxt(name);
}

function infoOf(extensions: unknown): Record<string, unknown> | undefined {
  if (typeof extensions !== "object" || extensions === null) return undefined;
  const ext = (extensions as Record<string, unknown>)["offer-receipt"];
  if (typeof ext !== "object" || ext === null) return undefined;
  const info = (ext as { info?: unknown }).info;
  return typeof info === "object" && info !== null ? (info as Record<string, unknown>) : undefined;
}

function isSigned(v: unknown): v is Signed {
  const s = v as Partial<Signed> | null;
  return typeof s?.format === "string" && typeof s.signature === "string";
}

/** The signed terms: the EIP-712 `payload`, or a JWS's middle segment. */
function offerPayload(o: Signed): SignedOfferPayload | null {
  const raw = o.format === "jws" ? jwsPayload(o.signature) : o.payload;
  const p = raw as Partial<SignedOfferPayload> | null;
  if (
    typeof p?.version !== "number" ||
    typeof p.resourceUrl !== "string" ||
    typeof p.scheme !== "string" ||
    typeof p.network !== "string" ||
    typeof p.asset !== "string" ||
    typeof p.payTo !== "string" ||
    typeof p.amount !== "string" ||
    !Number.isInteger(p.validUntil ?? 0)
  ) {
    return null;
  }
  return { ...(p as SignedOfferPayload), validUntil: p.validUntil ?? 0 };
}

function receiptPayload(raw: unknown): SignedReceiptPayload | null {
  const p = raw as Partial<SignedReceiptPayload> | null;
  if (
    typeof p?.version !== "number" ||
    typeof p.network !== "string" ||
    typeof p.resourceUrl !== "string" ||
    typeof p.payer !== "string" ||
    !Number.isInteger(p.issuedAt) ||
    (p.transaction !== undefined && typeof p.transaction !== "string")
  ) {
    return null;
  }
  return { ...(p as SignedReceiptPayload), transaction: p.transaction ?? "" };
}

function jwsPayload(compact: string): unknown {
  const part = compact.split(".")[1];
  if (!part) return null;
  try {
    const b64 = part.replaceAll("-", "+").replaceAll("_", "/");
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))));
  } catch {
    return null;
  }
}

/** EVM addresses compare without case; anything else exactly. */
function sameAddress(a: string, b: string): boolean {
  const hex = /^0x[0-9a-fA-F]{40}$/;
  return hex.test(a) && hex.test(b) ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}
