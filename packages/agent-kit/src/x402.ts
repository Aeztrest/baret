import type { Caip2, PaymentRequirements, SpendRecord, Verdict } from "@baret/guard";
import { type CheckOptions, guardOf, requireCleared, rulesOf } from "./wallet.js";

/**
 * Paying an HTTP 402 the way an agent should: read what the server asks, ask Baret about
 * the exact message together with the 402's own terms, and only then sign. Ported from
 * Metropolis `@baret/agent-kit` x402.ts; the family half (which entry it can pay, the
 * message, the scheme's signed payload) is the `ChainWallet`'s `x402`, and the protocol
 * version is this file's:
 *
 *   v1  the 402's body holds `accepts`; the payment goes in `X-PAYMENT` as
 *       `{ x402Version: 1, scheme, network, payload }`.
 *   v2  the `PAYMENT-REQUIRED` header holds `{ x402Version: 2, resource, accepts }`; the
 *       payment goes in `PAYMENT-SIGNATURE` as `{ x402Version: 2, resource, accepted,
 *       payload }`, `accepted` being the entry as the server sent it.
 *
 * Every value is base64 of JSON.
 */

/** A 402 entry a family can pay, in Baret's terms (CAIP-2 network, CAIP-19 asset). */
export interface X402OfferLike {
  /** The entry of `accepts` as the server sent it. */
  accept: { scheme: string; network: string };
  requirements: PaymentRequirements;
}

/** The family half of an x402 payment. */
export interface X402Payer<Offer extends X402OfferLike> {
  /** The entry of the 402's `accepts` this wallet can pay, or null. */
  offer(accepts: readonly unknown[]): Offer | null;
  /**
   * The message for an entry: its `/v1/analyze` request, and how to sign it into the
   * scheme's `payload` (EVM: `{ signature, authorization }`; Stellar: `{ transaction }`).
   */
  authorize(offer: Offer, now: number): Promise<{ request: unknown; sign(): Promise<unknown> }>;
}

export interface X402Wallet<Offer extends X402OfferLike> {
  readonly chain: Caip2;
  readonly account: string;
  readonly x402: X402Payer<Offer>;
}

/** The 402 could not be paid: off the protocol, or over what the caller allows. Nothing was signed. */
export class X402Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = "X402Error";
  }
}

export interface X402Options<Offer extends X402OfferLike> extends CheckOptions {
  wallet: X402Wallet<Offer>;
  /** The most this call may pay, in base units. A 402 asking more is not signed. */
  maxAmount?: bigint;
  /** The agent's payments of the last 24 hours, for the hourly and daily caps. */
  history?: readonly SpendRecord[];
  /** Request options for both requests (method, body, headers). */
  init?: RequestInit;
  fetch?: typeof fetch;
}

export interface X402Result {
  /** The paid answer, or the first one when the server asked for no payment. */
  response: Response;
  /** Null when the server asked for no payment. */
  requirements: PaymentRequirements | null;
  verdict: Verdict | null;
  /** What was paid, for the caller's `history`; null when nothing was or the server refused. */
  spend: SpendRecord | null;
}

/**
 * Requests `url`; when the answer is 402, checks the payment with Baret, signs it and
 * requests again with the X-PAYMENT header.
 *
 * Throws GuardBlockedError when Baret does not clear the payment and X402Error when the
 * 402 cannot be paid as asked; in both cases nothing was signed. A server that still
 * answers 402 after the payment was signed is returned as it is: read `response.status`.
 */
export async function payX402<Offer extends X402OfferLike>(
  url: string,
  options: X402Options<Offer>,
): Promise<X402Result> {
  const doFetch = options.fetch ?? fetch;
  const { wallet } = options;
  const first = await doFetch(url, options.init);
  if (first.status !== 402) {
    return { response: first, requirements: null, verdict: null, spend: null };
  }
  const required = await paymentRequired(first);
  const offer = wallet.x402.offer(required.accepts);
  if (!offer) throw new X402Error(`the 402 offers no "exact" payment on ${wallet.chain}`);
  const { requirements } = offer;
  const amount = BigInt(requirements.amount);
  if (options.maxAmount !== undefined && amount > options.maxAmount) {
    throw new X402Error(`the 402 asks ${amount}, over the ${options.maxAmount} this call allows`);
  }

  const now = (options.now ?? (() => Math.floor(Date.now() / 1000)))();
  const auth = await wallet.x402.authorize(offer, now);
  const verdict = await guardOf(options).evaluate({
    chain: wallet.chain,
    request: auth.request,
    account: wallet.account,
    payment: {
      origin: new URL(url).origin,
      requirements,
      spendHistory: [...(options.history ?? [])],
    },
    ...rulesOf(options),
  });
  requireCleared(verdict, wallet.chain, options);

  const payload = await auth.sign();
  const headers = new Headers(options.init?.headers);
  if (required.version === 1) {
    const { scheme, network } = offer.accept;
    headers.set("x-payment", base64Json({ x402Version: 1, scheme, network, payload }));
  } else {
    headers.set(
      "payment-signature",
      base64Json({
        x402Version: 2,
        ...(required.resource !== undefined ? { resource: required.resource } : {}),
        accepted: offer.accept,
        payload,
        ...(required.extensions !== undefined ? { extensions: required.extensions } : {}),
      }),
    );
  }
  const response = await doFetch(url, { ...options.init, headers });
  return {
    response,
    requirements,
    verdict,
    spend: response.ok
      ? { asset: requirements.asset, amount: requirements.amount, timestamp: now }
      : null,
  };
}

interface PaymentRequired {
  version: 1 | 2;
  accepts: unknown[];
  resource?: unknown;
  extensions?: unknown;
}

/** What the 402 asks for: the v2 header when there is one, else the body. */
async function paymentRequired(res: Response): Promise<PaymentRequired> {
  const header = res.headers.get("payment-required");
  let raw: Record<string, unknown> | null;
  try {
    raw = header ? JSON.parse(fromBase64(header)) : await res.json();
  } catch {
    throw new X402Error("the 402 answer is not readable");
  }
  // A body without a version is an early v1 server.
  const version = raw?.x402Version ?? 1;
  if (version !== 1 && version !== 2)
    throw new X402Error(`x402 version ${String(version)} is not supported`);
  if (!Array.isArray(raw?.accepts)) throw new X402Error("the 402 answer has no `accepts`");
  return {
    version,
    accepts: raw.accepts,
    ...(raw.resource !== undefined ? { resource: raw.resource } : {}),
    ...(raw.extensions !== undefined ? { extensions: raw.extensions } : {}),
  };
}

/** Base64 of UTF-8 JSON: `btoa` alone refuses characters past Latin-1. */
function base64Json(value: unknown): string {
  let bin = "";
  for (const b of new TextEncoder().encode(JSON.stringify(value))) bin += String.fromCharCode(b);
  return btoa(bin);
}

function fromBase64(text: string): string {
  return new TextDecoder().decode(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)));
}
