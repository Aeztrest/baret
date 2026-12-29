import {
  type ApprovalView,
  type Caip2,
  GuardUnreachableError,
  type PaymentContext,
  type PaymentRequirements,
  type SpendRecord,
  TransactionGuard,
  type Verdict,
} from "@baret/guard";
import {
  checkListing,
  type FoundListing,
  type ListingCheck,
  ListingRejected,
} from "./catalogue.js";
import {
  type BindingDeps,
  checkOffer,
  checkReceipt,
  type OfferCheck,
  OfferRejected,
  type ReceiptCheck,
  type SignedReceiptRaw,
  signedReceiptOf,
} from "./offer-receipt.js";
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
  /**
   * The entry of the 402's `accepts` this wallet can pay, or null. `upto` entries (a
   * ceiling the seller charges up to) only when `allow.upto`.
   */
  offer(accepts: readonly unknown[], allow?: { upto?: boolean }): Offer | null;
  /**
   * The message for an entry: its `/v1/analyze` request, and how to sign it into the
   * scheme's `payload` (EVM: `{ signature, authorization }`; Stellar: `{ transaction }`).
   * `payment` is what Baret needs beside the message to read it (EVM `upto` through
   * EIP-3009: the `salt` its nonce hashes).
   */
  authorize(
    offer: Offer,
    now: number,
  ): Promise<{
    request: unknown;
    payment?: Pick<PaymentContext, "salt">;
    sign(): Promise<unknown>;
  }>;
  /**
   * What the chain says about the settlement transaction the seller's receipt names
   * (TB.24d). Families without it leave `settlement` null.
   */
  settled?(offer: Offer, transaction: string, charged?: string): Promise<SettlementCheck>;
}

/** Who sent the settlement, and the known facilitator it is (null: on no list; TB.24d-2). */
export interface SettledBy {
  account: string;
  facilitator: string | null;
}

/** What the chain says about a seller's settlement transaction. */
export type SettlementCheck =
  | { status: "confirmed"; amount: string; settledBy?: SettledBy }
  | { status: "pending" }
  | { status: "mismatch"; reason: string; amount?: string; settledBy?: SettledBy }
  | { status: "unavailable"; reason: string };

export interface X402Wallet<Offer extends X402OfferLike> {
  readonly chain: Caip2;
  readonly account: string;
  readonly x402: X402Payer<Offer>;
}

/** The 402 could not be paid: off the protocol, or over what the caller allows. Nothing was signed. */
export class X402Error extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "X402Error";
  }
}

/**
 * The 402 is not what the catalogue listed (TB.24i): another payee, a higher price, a price
 * far above the other sellers', or a listing that does not cover it. Nothing was signed.
 */
export class X402ListingError extends X402Error {
  constructor(
    public readonly problem: ListingRejected["problem"],
    message: string,
  ) {
    super(message);
    this.name = "X402ListingError";
  }
}

/** How an owner approval ended without one (TB.24g). */
export type ApprovalOutcome = "rejected" | "expired" | "used" | "timeout" | "unavailable";

/**
 * The payment needed the owner's approval and did not get it. Nothing was signed.
 * `approvalId` is the request's id when one was opened: on `timeout` it may still be
 * approved, and passing it as `approval` then pays it.
 */
export class X402ApprovalError extends X402Error {
  constructor(
    public readonly outcome: ApprovalOutcome,
    public readonly approvalId: string | null,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "X402ApprovalError";
  }
}

/** Waiting for the owner when Baret holds a payment for their approval (TB.24g). */
export interface ApprovalWait {
  /** The longest to wait, in ms. Default 15 minutes, as long as the owner has to decide. */
  timeoutMs?: number;
  /** How often to ask where the request stands, in ms. Default 5 s. */
  pollMs?: number;
  /** Called once the request is open: tell whoever runs the agent it waits on the owner. */
  onRequested?: (approval: ApprovalView) => void;
  sleep?: (ms: number) => Promise<void>;
}

/** The approval half of the Baret client. */
export type Approver = Pick<TransactionGuard, "requestApproval" | "approval">;

export interface X402Options<Offer extends X402OfferLike> extends CheckOptions {
  wallet: X402Wallet<Offer>;
  /**
   * The most this call may pay, in base units. A 402 asking more is not signed. Setting it
   * also lets the wallet sign `upto` (a ceiling the seller charges up to, TB.24e) when the
   * 402 offers no `exact`: the ceiling it signs is then the 402's, at most this.
   */
  maxAmount?: bigint;
  /**
   * The agent's payments of the last 24 hours, for the hourly and daily caps. Left out,
   * Baret is told it does not know them: with caps set and no ledger of its own for the
   * key, it blocks (`X402_SPEND_HISTORY_UNAVAILABLE`) rather than count from zero.
   */
  history?: readonly SpendRecord[];
  /**
   * Called with the payment just before the signed request is sent, so a ledger can
   * count it first; `spend` in the result is null when the server then refused it.
   */
  beforeSend?: (spend: SpendRecord, paymentId: string) => Promise<void>;
  /**
   * The x402 `payment-identifier` of this logical payment (16–128 of `A-Za-z0-9_-`).
   * Pass the id of an earlier attempt to retry it: a seller that supports the extension
   * then answers from its cache instead of charging again. Default: a fresh `pay_…` id.
   */
  paymentId?: string;
  /**
   * Lookups for `offer-receipt` key binding (the site's `/.well-known/did.json` and DNS
   * `_controllers.<host>`). Default: this call's `fetch` and Node's resolver.
   */
  binding?: Partial<BindingDeps>;
  /**
   * The accounts this payer paid at `origin` on `network` before (TB.24c). Baret warns
   * (`X402_PAYEE_CHANGED`) when the site now names another one; a managed key's own
   * ledger replaces this list.
   */
  previousPayees?: (network: Caip2, origin: string) => Promise<readonly string[]>;
  /**
   * The assets (CAIP-19) this call may pay in, most preferred first (TB.24h). Left out, the
   * seller's first payable asset. Among entries in the chosen asset the wallet pays the
   * cheapest, `exact` before `upto`; it never compares prices across assets.
   * `"policy"`: the assets of the policy the owner bound to the API key, in its order
   * (TB.24h-2); with none bound, as left out.
   */
  assets?: readonly string[] | "policy";
  /** Reads that policy. Default: `guard` when it can, else a client for `baretUrl`. */
  policyReader?: Pick<TransactionGuard, "keyPolicy">;
  /**
   * Pay a seller whose entry settles before it serves (`extra.paymentFlow: "upfront"`):
   * a failed request is then already paid for. Default false: such entries are skipped.
   */
  allowUpfront?: boolean;
  /**
   * The catalogue listing this service was chosen from, and the other results
   * (`searchCatalogue`, `findListing`). A 402 with another payee, a higher price than
   * listed, or a price far above the other sellers' is refused with X402ListingError
   * before Baret is asked (TB.24i). Left out, nothing is compared.
   */
  found?: FoundListing;
  /**
   * An owner approval already granted for this payment (TB.24g): its id. Baret clears a
   * payment above the owner's `approveAbove` only with it, and only for the terms the
   * owner saw, once.
   */
  approval?: string;
  /**
   * When Baret blocks the payment only because it waits on the owner
   * (`X402_APPROVAL_REQUIRED`), ask the owner and wait for them; once approved, the 402 is
   * read again and paid with the approval. Rejected, expired, timed out or not reachable:
   * X402ApprovalError, nothing signed. Needs a managed API key. Left out, the payment is
   * blocked like any other.
   */
  waitApproval?: ApprovalWait;
  /** The approval calls. Default: `guard` when it has them, else a client for `baretUrl`. */
  approver?: Approver;
  /** Read the receipt's settlement transaction on chain (default true). */
  checkSettlement?: boolean;
  /**
   * How long to wait for that transaction while it is not mined yet (default 5 s, asked
   * every second). `timeoutMs: 0` reads it once.
   */
  settlementWait?: { timeoutMs?: number; pollMs?: number; sleep?: (ms: number) => Promise<void> };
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
  /**
   * What was paid, for the caller's `history`. Counted whenever a signed payment was sent,
   * unless the server refused it (it answered 402 again, or its receipt says it did not
   * settle): an error after the payment may still have been paid for, and a cap that
   * under-counts lets the agent spend past it. Null when nothing was sent or it was refused.
   */
  spend: SpendRecord | null;
  /** The payment's `payment-identifier`, to reuse when retrying it; null when nothing was paid. */
  paymentId: string | null;
  /** The server's settlement receipt (`PAYMENT-RESPONSE`, v1 `X-PAYMENT-RESPONSE`); null: none. */
  receipt: X402Receipt | null;
  /** The seller's signed offer for the entry paid (`offer-receipt`), as checked before signing. */
  signedOffer: OfferCheck | null;
  /**
   * The seller's signed receipt, checked after paying: `invalid` is reported, not thrown,
   * since the payment has already been sent. Null when nothing was paid.
   */
  signedReceipt: ReceiptCheck | null;
  /**
   * The settlement read on chain from `receipt.transaction` (TB.24d): `confirmed` when it
   * moved exactly the amount from the payer to `payTo`; `mismatch` when the receipt
   * names a transaction that did not; `pending` when it is not mined yet. Reported, not
   * thrown: the payment was already sent. Null: no transaction named, or the family
   * cannot read it, or `checkSettlement: false`.
   */
  settlement: SettlementCheck | null;
  /**
   * What the seller's receipt says it charged when that is above the amount signed
   * (TB.24e-1); null otherwise. The signature cannot move more, so `spend` stays at the
   * signed amount: the receipt is wrong, or the seller charged some other way.
   */
  overclaimed: string | null;
  /** How the 402 compared with the catalogue listing given as `found`; null: none given. */
  listing: ListingCheck | null;
  /** The seller's signed receipt as it sent it, to keep as proof; null when it sent none. */
  signedReceiptRaw: SignedReceiptRaw | null;
}

/** What the seller says happened to the payment. Its word, not checked on chain. */
export interface X402Receipt {
  success: boolean;
  /** The settlement transaction, in the network's own form. */
  transaction?: string;
  network?: string;
  payer?: string;
  errorReason?: string;
  /** upto: what the seller charged, in base units (at most the signed ceiling). */
  amount?: string;
}

/**
 * The longest a signed x402 authorization stays valid, in seconds, whatever the 402
 * asks: a long-lived authorization is one the payee can settle much later.
 */
export const X402_MAX_VALIDITY_SECONDS = 600;

/**
 * Requests `url`; when the answer is 402, checks the payment with Baret, signs it and
 * requests again with the payment header. A v2 402 whose `resource` is on another site
 * is refused.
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
    return {
      response: first,
      requirements: null,
      verdict: null,
      spend: null,
      paymentId: null,
      receipt: null,
      signedOffer: null,
      signedReceipt: null,
      settlement: null,
      overclaimed: null,
      listing: null,
      signedReceiptRaw: null,
    };
  }
  // The 402 must come from the site asked: a redirect to another site would have the agent
  // pay that site while every check names this one.
  if (first.url && originOf(first.url) !== new URL(url).origin) {
    throw new X402Error(`the 402 came from ${originOf(first.url)}, not ${new URL(url).origin}`);
  }
  const paymentId = options.paymentId ?? newPaymentId();
  if (!PAYMENT_ID.test(paymentId)) {
    throw new X402Error("a payment id is 16 to 128 letters, digits, '-' or '_'");
  }
  const required = await paymentRequired(first);
  const resourceUrl = (required.resource as { url?: unknown } | undefined)?.url;
  if (typeof resourceUrl === "string" && originOf(resourceUrl) !== new URL(url).origin) {
    // A 402 that names another site's resource is asking to be paid for something else.
    throw new X402Error(`the 402 is for ${resourceUrl}, not for ${new URL(url).origin}`);
  }
  const assets = options.assets === "policy" ? await policyAssets(options) : options.assets;
  const offer = chooseOffer(wallet, required.accepts, { ...options, assets });
  if (!offer)
    throw new X402Error(`the 402 offers no payment this wallet can make on ${wallet.chain}`);
  const { requirements } = offer;
  const amount = BigInt(requirements.amount);
  if (options.maxAmount !== undefined && amount > options.maxAmount) {
    throw new X402Error(`the 402 asks ${amount}, over the ${options.maxAmount} this call allows`);
  }

  let listing: ListingCheck | null = null;
  if (options.found) {
    const allow = { upto: options.maxAmount !== undefined };
    try {
      listing = checkListing(
        url,
        requirements,
        options.found,
        (a) => wallet.x402.offer([a], allow)?.requirements ?? null,
      );
    } catch (e) {
      if (e instanceof ListingRejected) throw new X402ListingError(e.problem, e.message);
      throw e;
    }
  }

  const now = (options.now ?? (() => Math.floor(Date.now() / 1000)))();
  const binding: BindingDeps = { fetch: doFetch, ...options.binding };
  let signedOffer: OfferCheck;
  let offerAsSent: Awaited<ReturnType<typeof checkOffer>>["signed"];
  try {
    ({ check: signedOffer, signed: offerAsSent } = await checkOffer(
      required.extensions,
      offer.accept as unknown as Record<string, unknown>,
      wallet.chain,
      url,
      now,
      binding,
    ));
  } catch (e) {
    if (e instanceof OfferRejected) throw new X402Error(e.message);
    throw e;
  }
  const auth = await wallet.x402.authorize(offer, now);
  const origin = new URL(url).origin;
  const previousPayees = await options.previousPayees?.(requirements.network as Caip2, origin);
  const verdict = await guardOf(options).evaluate({
    chain: wallet.chain,
    request: auth.request,
    account: wallet.account,
    payment: {
      origin,
      requirements,
      ...auth.payment,
      // Baret checks the offer itself: this side's word on it would prove nothing.
      ...(offerAsSent ? { signedOffer: offerAsSent } : {}),
      ...(options.history ? { spendHistory: [...options.history] } : {}),
      ...(previousPayees?.length ? { previousPayees: previousPayees.slice(-100) } : {}),
      ...(options.approval !== undefined ? { approval: options.approval } : {}),
    },
    ...rulesOf(options),
  });
  if (options.waitApproval && options.approval === undefined && waitsOnOwner(verdict, options)) {
    const approval = await ownerApproval(
      approverOf(options),
      { origin, requirements },
      options.waitApproval,
    );
    // The wait may outlast the 402 and the authorization's validity: read it again, sign
    // anew. Should the seller now ask other terms, the approval does not cover them.
    const { waitApproval: _wait, ...rest } = options;
    return payX402(url, { ...rest, approval, paymentId });
  }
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
        ...extensionsFor(required.extensions, paymentId),
      }),
    );
  }
  const spend: SpendRecord = {
    asset: requirements.asset,
    amount: requirements.amount,
    timestamp: now,
  };
  await options.beforeSend?.(spend, paymentId);
  const response = await paidFetch(doFetch, url, { ...options.init, headers });
  const settlement = settlementOf(response);
  const receipt = receiptOf(settlement);
  // 409: the id was used for another payment; the seller did not take this one.
  const refused = response.status === 402 || response.status === 409 || receipt?.success === false;
  // upto: the seller's word on what it charged counts, never above the signed ceiling; no
  // word counts the ceiling.
  const charged =
    requirements.scheme === "upto" &&
    receipt?.amount !== undefined &&
    BigInt(receipt.amount) <= BigInt(requirements.amount)
      ? receipt.amount
      : undefined;
  const overclaimed =
    receipt?.amount !== undefined && BigInt(receipt.amount) > BigInt(requirements.amount)
      ? receipt.amount
      : null;
  const paid: SpendRecord = charged !== undefined ? { ...spend, amount: charged } : spend;
  return {
    response,
    requirements,
    verdict,
    spend: refused ? null : paid,
    paymentId,
    receipt,
    signedOffer,
    settlement:
      options.checkSettlement !== false &&
      receipt?.success &&
      receipt.transaction &&
      wallet.x402.settled
        ? await settledSoon(wallet.x402, offer, receipt.transaction, charged, options)
        : null,
    overclaimed,
    listing,
    signedReceiptRaw: signedReceiptOf(settlement),
    signedReceipt: await checkReceipt(
      settlement,
      {
        url,
        network: wallet.chain,
        // CAIP-10: the address is the last part.
        payer: wallet.account.slice(wallet.account.lastIndexOf(":") + 1),
        payTo: String((offer.accept as unknown as Record<string, unknown>).payTo),
        now: (options.now ?? (() => Math.floor(Date.now() / 1000)))(),
      },
      binding,
    ),
  };
}

/**
 * The settlement, read again for a short while when the transaction is not mined yet:
 * sellers often answer before it is. Still `pending` after that is reported as it is.
 */
async function settledSoon<Offer extends X402OfferLike>(
  payer: X402Payer<Offer>,
  offer: Offer,
  transaction: string,
  charged: string | undefined,
  options: Pick<X402Options<Offer>, "settlementWait">,
): Promise<SettlementCheck | null> {
  const wait = options.settlementWait ?? {};
  const sleep = wait.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const pollMs = Math.max(wait.pollMs ?? 1_000, 1);
  const timeoutMs = wait.timeoutMs ?? 5_000;
  for (let waited = 0; ; waited += pollMs) {
    const check = (await payer.settled?.(offer, transaction, charged)) ?? null;
    if (check?.status !== "pending" || waited >= timeoutMs) return check;
    await sleep(pollMs);
  }
}

/**
 * Whether the owner's approval is all that stands between the agent and the payment: the
 * verdict blocks, every blocking finding is `X402_APPROVAL_REQUIRED`, and nothing else
 * would stop it (a Caution does, unless the caller signs on Caution).
 */
function waitsOnOwner(verdict: Verdict, options: { allowCaution?: boolean }): boolean {
  const approval = (f: Verdict["findings"][number]) => f.code === "X402_APPROVAL_REQUIRED";
  return (
    verdict.decision === "blocked" &&
    verdict.findings.some(approval) &&
    verdict.findings.every((f) => approval(f) || (!f.blocking && options.allowCaution === true))
  );
}

function approverOf(options: X402Options<X402OfferLike>): Approver {
  if (options.approver) return options.approver;
  const guard = options.guard as Partial<Approver> | undefined;
  if (guard?.requestApproval && guard.approval) return guard as Approver;
  if (options.baretUrl) {
    return new TransactionGuard({
      baseUrl: options.baretUrl,
      ...(options.baretApiKey ? { apiKey: options.baretApiKey } : {}),
    });
  }
  throw new X402ApprovalError("unavailable", null, "waiting on the owner needs `baretUrl`");
}

/**
 * The assets the owner's policy lets this key pay in; undefined when the key has no policy
 * of its own (none bound, or not a managed key). Unreadable is an error: Baret would then
 * not clear the payment either.
 */
async function policyAssets(
  options: X402Options<X402OfferLike>,
): Promise<readonly string[] | undefined> {
  const guard = options.guard as Partial<TransactionGuard> | undefined;
  const reader =
    options.policyReader ??
    (guard?.keyPolicy ? (guard as TransactionGuard) : undefined) ??
    (options.baretUrl
      ? new TransactionGuard({
          baseUrl: options.baretUrl,
          ...(options.baretApiKey ? { apiKey: options.baretApiKey } : {}),
        })
      : undefined);
  if (!reader) throw new X402Error('`assets: "policy"` needs `baretUrl`');
  try {
    return (await reader.keyPolicy(options.wallet.chain)).allowedAssets ?? undefined;
  } catch (err) {
    if (!(err instanceof GuardUnreachableError)) throw err;
    const code = (err.body as { error?: { code?: unknown } } | null)?.error?.code;
    // 404: an API from before this route. The policy itself is still enforced on the check.
    if (code === "managed_key_required" || err.status === 404) return undefined;
    throw err;
  }
}

/**
 * Opens an approval request and waits until the owner decides: the request's id when
 * they approve, X402ApprovalError otherwise. A read that fails is tried again until the
 * wait is over: the approval is only read, never assumed.
 */
async function ownerApproval(
  approver: Approver,
  payment: PaymentContext,
  wait: ApprovalWait,
): Promise<string> {
  let request: ApprovalView;
  try {
    request = await approver.requestApproval(payment);
  } catch (cause) {
    const why = cause instanceof Error ? cause.message : String(cause);
    throw new X402ApprovalError("unavailable", null, `the owner could not be asked: ${why}`, {
      cause,
    });
  }
  wait.onRequested?.(request);
  const sleep = wait.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const pollMs = Math.max(wait.pollMs ?? 5_000, 1);
  const timeoutMs = wait.timeoutMs ?? 900_000;
  let status = request.status;
  for (let waited = 0; status === "pending"; waited += pollMs) {
    if (waited >= timeoutMs) {
      throw new X402ApprovalError(
        "timeout",
        request.id,
        `the owner has not decided on ${request.id} yet; nothing was signed`,
      );
    }
    await sleep(pollMs);
    try {
      const now = await approver.approval(request.id);
      if (now.id === request.id) status = now.status;
    } catch {
      // Unread is still pending: keep waiting, never pay.
    }
  }
  if (status === "approved") return request.id;
  throw new X402ApprovalError(
    status,
    request.id,
    `the owner's approval is ${status}; nothing was signed`,
  );
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 3;

/**
 * The paid request (TB.24j). Redirects are followed by hand: on the same site, with the
 * payment (the seller may need it again; the signed payload settles once), at most three;
 * to another site, not at all, so the payment header never reaches a site it was not
 * made for. The redirect answer is then returned as it is.
 */
async function paidFetch(doFetch: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  const origin = new URL(url).origin;
  let at = url;
  let req: RequestInit = { ...init, redirect: "manual" };
  for (let hop = 0; ; hop++) {
    const res = await doFetch(at, req);
    const location = res.headers.get("location");
    if (!REDIRECTS.has(res.status) || !location || hop === MAX_REDIRECTS) return res;
    const next = new URL(location, at);
    if (next.origin !== origin) return res;
    at = next.href;
    if (res.status === 303) {
      const { body: _body, ...rest } = req;
      req = { ...rest, method: "GET" };
    }
  }
}

/**
 * The entry to pay (TB.24h), not just the first the wallet can: each entry is offered to
 * the wallet alone, upfront-settling ones are skipped unless allowed, then the asset is
 * the caller's first choice the seller takes (else the seller's first), and within it
 * `exact` before `exact` through Permit2 before `upto`, then the lowest amount.
 */
function chooseOffer<Offer extends X402OfferLike>(
  wallet: X402Wallet<Offer>,
  accepts: readonly unknown[],
  options: Pick<X402Options<Offer>, "maxAmount" | "allowUpfront"> & {
    assets?: readonly string[] | undefined;
  },
): Offer | null {
  const allow = { upto: options.maxAmount !== undefined };
  const payable = accepts
    .filter((a) => options.allowUpfront || flowOf(a) !== "upfront")
    .map((a) => wallet.x402.offer([a], allow))
    .filter((o): o is Offer => o !== null);
  if (payable.length === 0) return null;
  // CAIP-19 ids compare without case: an EVM address may come checksummed or not.
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const asset = options.assets
    ? options.assets.find((x) => payable.some((o) => same(o.requirements.asset, x)))
    : payable[0]?.requirements.asset;
  if (asset === undefined) return null;
  // Permit2 needs an approval made beforehand, so within a scheme it goes last. It is the
  // default method of `upto` and not of `exact`.
  const rank = (o: Offer) => {
    const method = extraOf(o.accept)?.assetTransferMethod;
    if (o.requirements.scheme === "exact") return method === "permit2" ? 1 : 0;
    return method === "eip3009" ? 2 : 3;
  };
  return (
    payable
      .filter((o) => same(o.requirements.asset, asset))
      .sort((a, b) => {
        if (rank(a) !== rank(b)) return rank(a) - rank(b);
        const d = BigInt(a.requirements.amount) - BigInt(b.requirements.amount);
        return d < 0n ? -1 : d > 0n ? 1 : 0;
      })[0] ?? null
  );
}

function flowOf(accept: unknown): unknown {
  return extraOf(accept)?.paymentFlow;
}

function extraOf(accept: unknown): Record<string, unknown> | null {
  const extra = (accept as { extra?: unknown } | null)?.extra;
  return typeof extra === "object" && extra !== null ? (extra as Record<string, unknown>) : null;
}

const PAYMENT_ID = /^[A-Za-z0-9_-]{16,128}$/;

function newPaymentId(): string {
  return `pay_${crypto.randomUUID().replaceAll("-", "")}`;
}

/**
 * The 402's extensions echoed back, with this payment's id when the seller offers
 * `payment-identifier` (its `info.id`; `required` and `schema` as the seller sent them).
 * A seller that does not offer it gets nothing new.
 */
function extensionsFor(offered: unknown, paymentId: string): { extensions?: unknown } {
  if (offered === undefined) return {};
  if (typeof offered !== "object" || offered === null) return { extensions: offered };
  const ext = { ...(offered as Record<string, unknown>) };
  const pid = ext["payment-identifier"];
  if (typeof pid === "object" && pid !== null) {
    const p = pid as { info?: Record<string, unknown> };
    ext["payment-identifier"] = { ...p, info: { ...(p.info ?? {}), id: paymentId } };
  }
  return { extensions: ext };
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** The seller's settlement answer as sent, or null when there is none or it is not JSON. */
function settlementOf(res: Response): Record<string, unknown> | null {
  const header = res.headers.get("payment-response") ?? res.headers.get("x-payment-response");
  if (!header) return null;
  try {
    const r = JSON.parse(fromBase64(header)) as unknown;
    return typeof r === "object" && r !== null ? (r as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function receiptOf(r: Record<string, unknown> | null): X402Receipt | null {
  if (typeof r?.success !== "boolean") return null;
  const text = (k: string) => (typeof r[k] === "string" ? { [k]: r[k] as string } : {});
  return {
    success: r.success,
    ...text("transaction"),
    ...text("network"),
    ...text("payer"),
    ...text("errorReason"),
    ...(typeof r.amount === "string" && /^\d+$/.test(r.amount) ? { amount: r.amount } : {}),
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
