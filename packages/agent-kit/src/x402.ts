import type { Caip2, PaymentRequirements, SpendRecord, Verdict } from "@baret/guard";
import { type CheckOptions, guardOf, requireCleared, rulesOf } from "./wallet.js";

/**
 * Paying an HTTP 402 the way an agent should: read what the server asks, ask Baret about
 * the exact message together with the 402's own terms, and only then sign. Ported from
 * Metropolis `@baret/agent-kit` x402.ts; the family half (which entry it can pay, the
 * message, the header) is the `ChainWallet`'s `x402`.
 */

/** A 402 entry a family can pay, in Baret's terms (CAIP-2 network, CAIP-19 asset). */
export interface X402OfferLike {
  requirements: PaymentRequirements;
}

/** The family half of an x402 payment. */
export interface X402Payer<Offer extends X402OfferLike> {
  /** The entry of the 402's `accepts` this wallet can pay, or null. */
  offer(accepts: readonly unknown[]): Offer | null;
  /** The message for an entry: its `/v1/analyze` request, and how to sign it into a header. */
  authorize(offer: Offer, now: number): Promise<{ request: unknown; sign(): Promise<string> }>;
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
  const body = (await first.json().catch(() => null)) as { accepts?: unknown } | null;
  if (!Array.isArray(body?.accepts)) throw new X402Error("the 402 answer has no `accepts`");
  const offer = wallet.x402.offer(body.accepts);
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

  const headers = new Headers(options.init?.headers);
  headers.set("x-payment", await auth.sign());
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
