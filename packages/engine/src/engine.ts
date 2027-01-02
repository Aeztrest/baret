import { randomUUID } from "node:crypto";
import { getChain, policyContext } from "@baret/chains";
import {
  type AddressSignals,
  type AnalyzeRequest,
  analyzeRequestSchema,
  applyPolicyChanges,
  type ChainConfig,
  ChainUnsupportedError,
  createPolicy,
  type EngineAdapter,
  type Family,
  type Finding,
  type FindingDraft,
  type GuardPolicy,
  InvalidRequestError,
  type PaymentContext,
  type PaymentLedger,
  parseCaip10,
  type Suggestion,
  type Verdict,
  verdictSchema,
} from "@baret/core";
import { decide } from "./decide.js";

export const ENGINE_VERSION = "0.2.0";

export interface EngineOptions {
  /** One adapter per family this deployment serves. */
  adapters: Partial<Record<Family, EngineAdapter>>;
  /** The chains this deployment serves (from `enabledChains(env)`). */
  chains: readonly ChainConfig[];
  /** Seconds a verdict stays valid for signing. */
  verdictTtlSeconds: number;
  /**
   * Checks the seller's signed offer of an x402 payment (TB.24b-2): null when it vouches
   * for the payment, else why not. The check needs the network (the site's key), so the
   * composition root supplies it; without it a signed offer counts as not checked.
   */
  checkOffer?: OfferChecker;
  /** Unix seconds; injectable for tests. */
  now?: () => number;
}

/** `sameAsset`: whether an asset as x402 names it is the payment's. Never throws. */
export type OfferChecker = (
  payment: PaymentContext,
  sameAsset: (asset: string) => boolean,
  now: number,
) => Promise<string | null>;

export interface AnalyzeContext {
  requestId?: string;
  ledger?: PaymentLedger;
  /**
   * The API found the owner's approval for exactly this payment's terms (TB.24g): a
   * payment above `approveAbove` is then not `X402_APPROVAL_REQUIRED`. Never read from
   * the request.
   */
  approved?: boolean;
}

export interface Engine {
  /**
   * `requestId`: the caller's id for this request (the API's `x-request-id`); else a new UUID.
   * `ledger`: Baret's own x402 ledger for the caller's key (ADR-0023); when given, it
   * replaces the request's `spendHistory` and a payee it never saw is `X402_NEW_PAYEE`.
   */
  analyze(input: unknown, context?: AnalyzeContext): Promise<Verdict>;
  /**
   * Live signals about one address from its family's adapter (TP.8a); null when the family
   * has none. Throws ChainUnsupportedError for a chain this engine does not serve.
   */
  signals(chain: string, address: string): Promise<AddressSignals | null>;
  chains: readonly ChainConfig[];
}

/**
 * The analysis entry point (docs/architecture/engine.md §1): validate, resolve the chain
 * and its adapter, let the adapter analyse, decide under the policy, assemble the verdict
 * and check it against its schema before anyone sees it.
 *
 * Throws InvalidRequestError (400), ChainUnsupportedError (400) and, from adapters,
 * ChainUnavailableError (503). Never returns a verdict it could not complete.
 */
export function createEngine(options: EngineOptions): Engine {
  const served = new Map(options.chains.map((c) => [c.id, c]));

  async function analyze(input: unknown, context?: AnalyzeContext): Promise<Verdict> {
    const parsed = analyzeRequestSchema.safeParse(input);
    if (!parsed.success)
      throw new InvalidRequestError(parsed.error.issues[0]?.message ?? "invalid request");
    const req: AnalyzeRequest = parsed.data;

    const chain = served.get(req.chain);
    if (!chain) {
      throw new ChainUnsupportedError(
        getChain(req.chain)
          ? `${req.chain} is not enabled on this deployment`
          : `${req.chain} is not a chain Baret supports`,
      );
    }
    const adapter = options.adapters[chain.family];
    if (!adapter) throw new ChainUnsupportedError(`no ${chain.family} adapter on this deployment`);
    const request = adapter.requestSchema.safeParse(req.request);
    if (!request.success) {
      throw new InvalidRequestError(request.error.issues[0]?.message ?? "invalid request");
    }

    const now = options.now?.() ?? Math.floor(Date.now() / 1000);
    const policy = appliedPolicy(req, chain);

    const ledger = req.payment ? context?.ledger : undefined;
    const payment: PaymentContext | null = req.payment
      ? ledger
        ? withLedgerHistory(req.payment, ledger)
        : req.payment
      : null;
    const [result, offerProblem] = await Promise.all([
      adapter.analyze({
        chain,
        request: request.data,
        account: req.account ?? null,
        policy,
        payment,
        origin: req.origin ?? null,
        now,
      }),
      payment?.signedOffer
        ? options.checkOffer
          ? options.checkOffer(payment, sameAssetAs(payment, chain, adapter), now)
          : "unchecked"
        : null,
    ]);

    const changed = payment ? payeeChanged(policy, payment) : [];
    const drafts = [
      ...result.drafts,
      ...(payment && offerProblem !== null ? offerInvalid(payment, offerProblem) : []),
      ...changed,
      // A changed payee is also a new one; it says more, so it stands alone.
      ...(payment && ledger && changed.length === 0 ? newPayee(policy, payment, ledger) : []),
      ...(payment ? approvalRequired(chain, policy, payment, context?.approved === true) : []),
    ];
    const sources = [...result.sources];
    if (ledger) sources.push({ name: "payment-ledger", status: ledger.status });
    // Said only when the offer vouched for the payment: a finding tells the rest.
    if (payment?.signedOffer && offerProblem === null) {
      sources.push({ name: "x402-signed-offer", status: "ok" });
    }
    const decided = decide(policy, drafts);
    const verdict: Verdict = {
      decision: decided.decision,
      findings: decided.findings,
      firedRules: decided.firedRules,
      suggestions: suggestionsFor(decided.findings),
      confidence: decided.findings.some((f) => f.code.endsWith("_UNAVAILABLE"))
        ? "low"
        : result.confidence,
      estimatedChanges: result.estimatedChanges,
      allowances: result.allowances,
      sources,
      chain: chain.id,
      pinnedAt: result.pinnedAt,
      expiresAt: now + options.verdictTtlSeconds,
      meta: {
        requestId: context?.requestId ?? randomUUID(),
        engineVersion: ENGINE_VERSION,
        adapterVersion: adapter.version,
        simulation: result.simulation,
        analyzedAt: new Date(now * 1000).toISOString(),
        ...(req.integratorRequestId ? { integratorRequestId: req.integratorRequestId } : {}),
      },
    };
    // The verdict is a contract with every client: never send one that breaks it.
    return verdictSchema.parse(verdict);
  }

  async function signals(chainId: string, address: string): Promise<AddressSignals | null> {
    const chain = served.get(chainId);
    if (!chain) throw new ChainUnsupportedError(`${chainId} is not enabled on this deployment`);
    const adapter = options.adapters[chain.family];
    return adapter?.signals ? adapter.signals(chain, address) : null;
  }

  return { analyze, signals, chains: options.chains };
}

/** The policy a request is judged under: its own, or a template for this chain with its changes. */
export function appliedPolicy(
  req: Pick<AnalyzeRequest, "policy" | "policyTemplate" | "policyChanges">,
  chain: ChainConfig,
): GuardPolicy {
  if (req.policy) return req.policy;
  const template = createPolicy(req.policyTemplate ?? "balanced", policyContext(chain));
  return req.policyChanges ? applyPolicyChanges(template, req.policyChanges) : template;
}

/**
 * The ledger's history and payees replace the caller's; an unreadable ledger leaves none
 * (fail-closed for the caps; the new-payee warning covers the payee).
 */
function withLedgerHistory(payment: PaymentContext, ledger: PaymentLedger): PaymentContext {
  const { spendHistory: _caller, previousPayees: _payees, ...rest } = payment;
  return ledger.status === "ok"
    ? { ...rest, spendHistory: ledger.spendHistory, previousPayees: ledger.originPayees }
    : rest;
}

function offerInvalid(payment: PaymentContext, problem: string): FindingDraft[] {
  return [
    {
      code: "X402_OFFER_INVALID",
      values: { origin: new URL(payment.origin).origin },
      details: { problem },
    },
  ];
}

/** Whether an asset as an x402 entry names it (a contract address) is the payment's. */
function sameAssetAs(payment: PaymentContext, chain: ChainConfig, adapter: EngineAdapter) {
  const { asset } = payment.requirements;
  const reference = asset.slice(asset.lastIndexOf(":") + 1);
  return (named: string) =>
    adapter.x402Asset
      ? adapter.x402Asset(chain, named) === asset
      : named.toLowerCase() === reference.toLowerCase();
}

/**
 * TB.24g: above the owner's `approveAbove` for the asset, a payment waits for the owner
 * unless the API holds their yes for exactly these terms. The caps still apply on top.
 */
function approvalRequired(
  chain: ChainConfig,
  policy: GuardPolicy,
  payment: PaymentContext,
  approved: boolean,
): FindingDraft[] {
  const { asset, amount } = payment.requirements;
  const same = (a: string) => a.toLowerCase() === asset.toLowerCase();
  const cap = policy.core.x402.caps.find((c) => same(c.asset));
  if (!cap || cap.approveAbove === null || approved) return [];
  if (BigInt(amount) <= BigInt(cap.approveAbove)) return [];
  const meta = [chain.usdc, chain.nativeAsset].find((a) => a && same(a.id));
  const fmt = (v: string) => formatUnits(BigInt(v), meta?.decimals ?? 0);
  return [
    {
      code: "X402_APPROVAL_REQUIRED",
      values: {
        origin: new URL(payment.origin).origin,
        actual: fmt(amount),
        cap: fmt(cap.approveAbove),
        asset: meta?.symbol ?? asset,
      },
      rule: "core.x402.caps",
    },
  ];
}

/** Base units as a decimal string, without trailing zeros. */
function formatUnits(v: bigint, decimals: number): string {
  if (decimals === 0) return v.toString();
  const base = 10n ** BigInt(decimals);
  const frac = (v % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return frac ? `${v / base}.${frac}` : (v / base).toString();
}

function pinnedFor(policy: GuardPolicy, payment: PaymentContext): boolean {
  const { network, payTo } = payment.requirements;
  const origin = new URL(payment.origin).origin;
  return policy.core.x402.merchants
    .filter((m) => new URL(m.origin).origin === origin)
    .flatMap((m) => m.payTo.map(parseCaip10))
    .some((a) => a?.chain === network && a.address.toLowerCase() === payTo.toLowerCase());
}

/**
 * TB.24c: the payer paid this site at other accounts before and never at this one, and the
 * owner did not pin it. Addresses compare lower-cased, as the ledger keeps them.
 */
function payeeChanged(policy: GuardPolicy, payment: PaymentContext): FindingDraft[] {
  const previous = [...new Set((payment.previousPayees ?? []).map((p) => p.toLowerCase()))];
  const payTo = payment.requirements.payTo;
  if (previous.length === 0 || previous.includes(payTo.toLowerCase())) return [];
  if (pinnedFor(policy, payment)) return [];
  return [
    {
      code: "X402_PAYEE_CHANGED",
      values: {
        origin: new URL(payment.origin).origin,
        recipient: payTo,
        previous: previous.slice(0, 3).join(", ") + (previous.length > 3 ? ", …" : ""),
      },
    },
  ];
}

/**
 * ADR-0023: the key never paid this payee on this network (or the ledger cannot say), and
 * the owner did not pin it for the site. Addresses compare lower-cased, as the ledger keeps them.
 */
function newPayee(
  policy: GuardPolicy,
  payment: PaymentContext,
  ledger: PaymentLedger,
): FindingDraft[] {
  if (ledger.status === "ok" && ledger.paidBefore) return [];
  if (pinnedFor(policy, payment)) return [];
  const origin = new URL(payment.origin).origin;
  return [{ code: "X402_NEW_PAYEE", values: { origin, recipient: payment.requirements.payTo } }];
}

/** An unlimited approval the same request only needs part of: suggest the bounded amount. */
function suggestionsFor(findings: readonly Finding[]): Suggestion[] {
  return findings
    .filter((f) => f.code === "APPROVAL_UNLIMITED" && f.values.amount)
    .map((f) => ({
      code: f.code,
      values: { amount: f.values.amount ?? "", asset: f.values.asset ?? "" },
    }));
}
