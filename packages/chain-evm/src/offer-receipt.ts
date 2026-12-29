import {
  offerReceiptSigner,
  type SignedOfferPayload,
  type SignedReceiptPayload,
} from "./wallet/index.js";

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
 * has already happened. Both formats are verified: EIP-712 (TB.24b) and compact JWS with
 * ES256K or EdDSA, whose `kid` is the site's own `did:web` key or a `did:jwk` the site's
 * DNS lists (TB.24b-1).
 *
 * Shared by the payer (`@baret/agent-kit`) and the API, which checks the offer itself
 * (TB.24b-2) since the payer's word on it proves nothing. It lives in the EVM family
 * because EIP-712 is that family's signature, whatever network the payment is on.
 */

export type Binding = "payTo" | "did:web" | "dns";

export type ReceiptCheck =
  | { status: "none" }
  | { status: "unchecked"; format: string }
  | { status: "verified"; signer: string; binding: Binding; transaction: string | null }
  | { status: "invalid"; reason: string };

export interface BindingDeps {
  fetch: typeof fetch;
  resolveTxt?: (name: string) => Promise<string[][]>;
}

/** Why a signed offer does not vouch for a payment. */
export type OfferProblem =
  /** It names other terms than the payment's, or no terms at all. */
  | "terms"
  | "version"
  | "expired"
  /** It is for another site's resource. */
  | "resource"
  | "signature"
  /** The key that signed it is not shown to be the site's. */
  | "key"
  /** A format this code does not verify. */
  | "format";

/** An offer that must not be paid: the reason, for the caller's error. */
export class OfferRejected extends Error {
  constructor(
    public readonly problem: OfferProblem,
    message: string,
  ) {
    super(message);
    this.name = "OfferRejected";
  }
}

/** A signed offer or receipt as the seller sent it. */
export interface Signed {
  format: string;
  signature: string;
  payload?: unknown;
}

/** A signed receipt as the seller sent it: what a later dispute needs. */
export type SignedReceiptRaw = Signed;

/** The signed receipt in a settlement answer, unchecked; null when there is none. */
export function signedReceiptOf(
  settlement: Record<string, unknown> | null,
): SignedReceiptRaw | null {
  const receipt = infoOf(settlement?.extensions)?.receipt;
  return isSigned(receipt) ? receipt : null;
}

/** How long a receipt's `issuedAt` may lie from the client's clock, in seconds. */
const RECEIPT_CLOCK_SKEW = 600;

/** The payment a signed offer must name. */
export interface OfferTerms {
  scheme: string;
  /** Whether the offer's network is the payment's (CAIP-2, or a v1 name the caller knows). */
  network: (network: string) => boolean;
  /** Whether the offer's asset, as x402 names it (a contract address), is the payment's. */
  asset: (asset: string) => boolean;
  payTo: string;
  amount: string;
}

/**
 * The signed offers of a 402 for the terms about to be paid, the one to check first:
 * null when the seller signs none of its offers. Throws OfferRejected when it signs
 * offers but none for these terms.
 */
export function signedOfferFor(extensions: unknown, terms: OfferTerms): Signed | null {
  const offers = infoOf(extensions)?.offers;
  if (!Array.isArray(offers) || offers.length === 0) return null;
  const same = offers.filter(isSigned).filter((o) => namesTerms(offerPayload(o), terms));
  if (same.length === 0) {
    throw new OfferRejected(
      "terms",
      "the seller signs its offers, but not the terms of the entry it would be paid by",
    );
  }
  return (
    same.find((o) => o.format === "eip712") ??
    same.find((o) => o.format === "jws") ??
    same[0] ??
    null
  );
}

/**
 * Checks one signed offer against the payment it should vouch for, on the site at `url`.
 * Throws OfferRejected when it does not: other terms, forged, foreign, expired, or in a
 * format that cannot be verified.
 */
export async function checkSignedOffer(
  signed: Signed,
  terms: OfferTerms,
  url: string,
  now: number,
  deps: BindingDeps,
): Promise<{ signer: string; binding: Binding }> {
  if (signed.format !== "eip712" && signed.format !== "jws") {
    throw new OfferRejected("format", `offers signed as ${signed.format} cannot be verified`);
  }
  const payload = offerPayload(signed);
  if (!payload || !namesTerms(payload, terms)) {
    throw new OfferRejected("terms", "the signed offer names other terms than the payment");
  }
  if (payload.version !== 1) {
    throw new OfferRejected("version", `signed offer version ${payload.version}`);
  }
  if (payload.validUntil !== 0 && now > payload.validUntil) {
    throw new OfferRejected("expired", "the signed offer has expired");
  }
  const origin = new URL(url).origin;
  if (originOf(payload.resourceUrl) !== origin) {
    throw new OfferRejected(
      "resource",
      `the signed offer is for ${payload.resourceUrl}, not ${origin}`,
    );
  }
  const v = await verifySigned("offer", signed, payload, payload.payTo, origin, deps);
  if ("problem" in v) throw new OfferRejected(v.problem, `the offer: ${v.reason}`);
  return v;
}

function namesTerms(p: SignedOfferPayload | null, terms: OfferTerms): boolean {
  return (
    p !== null &&
    p.scheme === terms.scheme &&
    terms.network(p.network) &&
    terms.asset(p.asset) &&
    sameAddress(p.payTo, terms.payTo) &&
    p.amount === terms.amount
  );
}

/** Checks the seller's signed receipt in its settlement answer. Never throws. */
export async function checkReceipt(
  settlement: Record<string, unknown> | null,
  expected: { url: string; network: string; payer: string; payTo: string; now: number },
  deps: BindingDeps,
): Promise<ReceiptCheck> {
  const receipt = infoOf(settlement?.extensions)?.receipt;
  if (!isSigned(receipt)) return { status: "none" };
  if (receipt.format !== "eip712" && receipt.format !== "jws") {
    return { status: "unchecked", format: receipt.format };
  }
  const p = receiptPayload(
    receipt.format === "jws" ? jwsPayload(receipt.signature) : receipt.payload,
  );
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
  const v = await verifySigned("receipt", receipt, p, expected.payTo, origin, deps);
  if ("problem" in v) return { status: "invalid", reason: `the receipt: ${v.reason}` };
  return {
    status: "verified",
    ...v,
    transaction: p.transaction === "" ? null : p.transaction,
  };
}

type Verified = { signer: string; binding: Binding } | { problem: OfferProblem; reason: string };

const BAD_SIGNATURE = { problem: "signature", reason: "the signature does not verify" } as const;
const badSignature = (reason: string) => ({ problem: "signature", reason }) as const;
const notTheSites = (reason: string) => ({ problem: "key", reason }) as const;

/**
 * Who signed `signed` and why that key speaks for the site, or the reason it does not.
 * EIP-712: the recovered address, bound by payTo, did.json or DNS. JWS: the `kid`, whose
 * key is in the site's own did.json (`did:web:<host>`) or is a `did:jwk` the site's DNS
 * lists; the signature is checked with that key.
 */
async function verifySigned(
  kind: "offer" | "receipt",
  signed: Signed,
  payload: SignedOfferPayload | SignedReceiptPayload,
  payTo: string,
  origin: string,
  deps: BindingDeps,
): Promise<Verified> {
  if (signed.format === "jws") return verifyJws(signed.signature, origin, deps);
  const signer = await offerReceiptSigner(kind, payload, signed.signature);
  if (!signer) return BAD_SIGNATURE;
  const binding = await bindingOf(signer, payTo, origin, deps);
  if (!binding) return notTheSites(`the key ${signer} is not shown to be ${origin}'s`);
  return { signer, binding };
}

const JWS_ALGS: Record<string, { kty: string; crv: string }> = {
  ES256K: { kty: "EC", crv: "secp256k1" },
  EdDSA: { kty: "OKP", crv: "Ed25519" },
};

async function verifyJws(compact: string, origin: string, deps: BindingDeps): Promise<Verified> {
  const [h, p, sig, extra] = compact.split(".");
  if (!h || !p || !sig || extra !== undefined) return badSignature("not a compact JWS");
  const header = decodeJson(h) as { alg?: unknown; kid?: unknown } | null;
  const alg = typeof header?.alg === "string" ? header.alg : "";
  const kid = typeof header?.kid === "string" ? header.kid : "";
  const want = JWS_ALGS[alg];
  if (!want) return badSignature(`JWS algorithm ${alg || "none"} is not accepted`);
  const found = await jwsKey(kid, origin, deps);
  if (typeof found === "string") return notTheSites(found);
  const { jwk, binding } = found;
  if (jwk.kty !== want.kty || jwk.crv !== want.crv) {
    return badSignature(`the key of ${kid} is not ${alg}`);
  }
  try {
    const { createPublicKey, verify } = await import("node:crypto");
    const key = createPublicKey({ key: jwk as never, format: "jwk" });
    const data = new TextEncoder().encode(`${h}.${p}`);
    const signature = bytesOf(sig);
    const ok =
      alg === "EdDSA"
        ? verify(null, data, key, signature)
        : verify("sha256", data, { key, dsaEncoding: "ieee-p1363" }, signature);
    return ok ? { signer: kid, binding } : BAD_SIGNATURE;
  } catch {
    return BAD_SIGNATURE;
  }
}

type Jwk = { kty?: unknown; crv?: unknown; [k: string]: unknown };

/** The public key `kid` names, and how it is the site's; a reason when it is not. */
async function jwsKey(
  kid: string,
  origin: string,
  deps: BindingDeps,
): Promise<{ jwk: Jwk; binding: Binding } | string> {
  const host = new URL(origin).hostname;
  if (kid.startsWith("did:web:")) {
    const [did, fragment] = kid.split("#");
    // did:web:<host> only: a key of another domain's document is not this site's.
    if (did !== `did:web:${encodeURIComponent(host)}` || !fragment) {
      return `the key ${kid} is not ${origin}'s`;
    }
    try {
      const res = await deps.fetch(`${origin}/.well-known/did.json`, { redirect: "error" });
      if (!res.ok) return `${origin} publishes no DID document`;
      const doc = (await res.json()) as { verificationMethod?: unknown };
      const methods = Array.isArray(doc.verificationMethod) ? doc.verificationMethod : [];
      const m = methods.find((x: unknown) => {
        const id = (x as { id?: unknown })?.id;
        return id === kid || id === `#${fragment}`;
      }) as { publicKeyJwk?: unknown } | undefined;
      const jwk = m?.publicKeyJwk;
      if (typeof jwk !== "object" || jwk === null) return `${origin}'s DID document has no ${kid}`;
      return { jwk: jwk as Jwk, binding: "did:web" };
    } catch {
      return `${origin}'s DID document could not be read`;
    }
  }
  if (kid.startsWith("did:jwk:")) {
    const did = kid.split("#")[0] ?? "";
    const jwk = decodeJson(did.slice("did:jwk:".length)) as Jwk | null;
    if (!jwk) return `${kid} holds no key`;
    const listed = await dnsControllers(host, deps.resolveTxt ?? nodeResolveTxt);
    if (!listed.includes(did)) return `the key ${did.slice(0, 40)}… is not in ${host}'s DNS`;
    return { jwk, binding: "dns" };
  }
  return `JWS key ${kid || "(none)"} cannot be resolved`;
}

/** The `controller=` values of the site's `_controllers.<host>` TXT records; none on failure. */
async function dnsControllers(
  host: string,
  resolveTxt: (name: string) => Promise<string[][]>,
): Promise<string[]> {
  try {
    const records = await resolveTxt(`_controllers.${host}`);
    return records.flatMap((chunks) => {
      const fields = chunks
        .join("")
        .split(";")
        .map((f) => f.trim());
      if (fields[0] !== "v=1") return [];
      return fields.filter((f) => f.startsWith("controller=")).map((f) => f.slice(11));
    });
  } catch {
    return [];
  }
}

function bytesOf(b64url: string): Uint8Array {
  const b64 = b64url.replaceAll("-", "+").replaceAll("_", "/");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

function decodeJson(b64url: string): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytesOf(b64url)));
  } catch {
    return null;
  }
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

/** The signed terms, unchecked: the EIP-712 `payload`, or a JWS's middle segment. */
export function offerPayload(o: Signed): SignedOfferPayload | null {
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
  return part ? decodeJson(part) : null;
}

/** EVM addresses compare without case; anything else exactly. */
export function sameAddress(a: string, b: string): boolean {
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
