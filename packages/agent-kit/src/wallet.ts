import {
  type AnalyzeRequest,
  type Caip2,
  type GuardPolicy,
  type PolicyTemplateName,
  TransactionGuard,
  type Verdict,
  verdictRefusal,
} from "@baret/guard";

/**
 * An agent's wallet that cannot sign what Baret has not cleared. Ported from Metropolis
 * `@baret/agent-kit` AgentWallet (Monad-only) onto the multichain contract: the family's
 * half (building the request, preparing, signing, sending) is a `ChainWallet` from
 * `chain-<family>/wallet`, so this file never touches a chain library.
 */

/** The family half of an agent's wallet. `evmWallet` in `@baret/chain-evm/wallet` is one. */
export interface ChainWallet<Call> {
  readonly chain: Caip2;
  /** The signer's address in the family's own form. */
  readonly address: string;
  /** The same, as CAIP-10: whose balances Baret protects. */
  readonly account: string;
  /** The family payload of a `/v1/analyze` body for this call. */
  callRequest(call: Call): unknown;
  /** Prepares and signs the call; returns it serialized, ready to send. */
  sign(call: Call): Promise<string>;
  /** Broadcasts a signed call; returns its hash. */
  send(raw: string): Promise<string>;
}

/** Baret did not clear the call or the payment. Nothing was signed. */
export class GuardBlockedError extends Error {
  constructor(public readonly verdict: Verdict) {
    const codes = verdict.findings.map((f) => f.code).join(", ") || "no findings";
    super(`Baret answered ${verdict.decision}: ${codes}`);
    this.name = "GuardBlockedError";
  }
}

/** Baret's answer cannot be signed on: it expired, or it is for another chain. */
export class VerdictRefusedError extends Error {
  constructor(
    public readonly reason: "expired" | "wrong_chain",
    public readonly verdict: Verdict,
  ) {
    super(`Baret's answer cannot be used: ${reason}`);
    this.name = "VerdictRefusedError";
  }
}

/** What the agent says a call is for, given to the reviewer. */
export interface SignOptions {
  intent?: string;
}

/**
 * A second check after Baret's, for example a model comparing the call with the agent's
 * stated intent. It can only veto: it is asked only about calls Baret cleared.
 */
export type Reviewer<Call> = (r: {
  call: Call;
  intent: string | undefined;
  verdict: Verdict;
}) => Promise<{ approved: boolean; reason?: string }>;

export class ReviewerVetoError extends Error {
  constructor(public readonly reason: string) {
    super(`the reviewer refused the call: ${reason}`);
    this.name = "ReviewerVetoError";
  }
}

/** Rules for every check: a template by name, or a whole policy. */
export type Rules = { policyTemplate: PolicyTemplateName } | { policy: GuardPolicy };

export interface CheckOptions {
  /** The Baret server. Not needed when `guard` is given. */
  baretUrl?: string;
  baretApiKey?: string;
  /**
   * Baret's public keys (Ed25519, hex). When set, only a verdict one of them signed for
   * exactly this request clears it (`attestationKeys` in @baret/guard).
   */
  baretKeys?: readonly string[];
  guard?: Pick<TransactionGuard, "evaluate">;
  /** Default: the Balanced template. */
  rules?: Rules;
  /**
   * Sign when Baret answers Caution. Off by default: a Caution is a finding for a person
   * to read, and an agent cannot read it.
   */
  allowCaution?: boolean;
  /** Unix seconds. */
  now?: () => number;
}

export interface AgentWalletOptions<Call> extends CheckOptions {
  wallet: ChainWallet<Call>;
  reviewer?: Reviewer<Call>;
}

export interface Signed {
  raw: string;
  verdict: Verdict;
}

export function guardOf(o: CheckOptions): Pick<TransactionGuard, "evaluate"> {
  if (o.guard) return o.guard;
  if (!o.baretUrl) throw new Error("needs `baretUrl` (or a `guard`)");
  return new TransactionGuard({
    baseUrl: o.baretUrl,
    ...(o.baretApiKey ? { apiKey: o.baretApiKey } : {}),
    ...(o.baretKeys ? { attestationKeys: o.baretKeys } : {}),
  });
}

/**
 * Throws unless the verdict lets an agent sign now: Safe, or Caution with `allowCaution`,
 * for this chain, not expired.
 */
export function requireCleared(verdict: Verdict, chain: Caip2, o: CheckOptions): void {
  const cleared =
    verdict.decision === "safe" || (verdict.decision === "caution" && o.allowCaution === true);
  if (!cleared) throw new GuardBlockedError(verdict);
  const now = (o.now ?? (() => Math.floor(Date.now() / 1000)))();
  const refusal = verdictRefusal(verdict, { chain, now });
  if (refusal) throw new VerdictRefusedError(refusal, verdict);
}

export function rulesOf(o: CheckOptions): Rules {
  return o.rules ?? { policyTemplate: "balanced" };
}

/**
 * `guardedSubmit` asks Baret about the exact call, and only on Safe (or Caution with
 * `allowCaution`) does the signer see it. Blocked, an unreachable server, an answer off
 * the contract, an expired answer or one for another chain all end the same way: an
 * error, and nothing signed.
 */
export class AgentWallet<Call> {
  readonly chain: Caip2;
  readonly address: string;
  private readonly guard: Pick<TransactionGuard, "evaluate">;

  constructor(private readonly options: AgentWalletOptions<Call>) {
    this.chain = options.wallet.chain;
    this.address = options.wallet.address;
    this.guard = guardOf(options);
  }

  /** The `/v1/analyze` body for a call. */
  request(call: Call): AnalyzeRequest {
    const { wallet } = this.options;
    return {
      chain: wallet.chain,
      request: wallet.callRequest(call),
      account: wallet.account,
      ...rulesOf(this.options),
    };
  }

  /** Baret's verdict on a call, without signing anything. */
  evaluate(call: Call): Promise<Verdict> {
    return this.guard.evaluate(this.request(call));
  }

  /**
   * Checks, then signs. Throws GuardBlockedError when Baret does not clear the call,
   * VerdictRefusedError when its answer cannot be used, ReviewerVetoError when the
   * reviewer refuses. The reviewer is asked only about calls Baret cleared.
   */
  async guardedSign(call: Call, options: SignOptions = {}): Promise<Signed> {
    const verdict = await this.evaluate(call);
    requireCleared(verdict, this.chain, this.options);
    if (this.options.reviewer) {
      const review = await this.options.reviewer({ call, intent: options.intent, verdict });
      if (!review.approved) throw new ReviewerVetoError(review.reason ?? "no reason given");
    }
    return { raw: await this.options.wallet.sign(call), verdict };
  }

  /** Checks, signs and broadcasts. */
  async guardedSubmit(
    call: Call,
    options: SignOptions = {},
  ): Promise<{ hash: string; verdict: Verdict }> {
    const { raw, verdict } = await this.guardedSign(call, options);
    return { hash: await this.options.wallet.send(raw), verdict };
  }
}
