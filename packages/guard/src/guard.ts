import {
  type AnalyzeRequest,
  type ApprovalView,
  analyzeRequestSchema,
  approvalViewSchema,
  type Caip2,
  type KeyPolicyView,
  keyPolicyViewSchema,
  type PaymentContext,
  paymentContextSchema,
  type Verdict,
  verdictSchema,
} from "@baret/core";
import { type AttestationProblem, attestationProblem } from "./attestation.js";

/**
 * The client for Baret's `/v1/analyze`, on any chain the server serves. Ported from
 * Metropolis `@baret/guard` 0.1.x onto the multichain contract (`chain` as CAIP-2,
 * GuardPolicy v2, the v2 Verdict). It never signs or sends anything.
 */

/** Baret could not be reached or answered with something it should not. */
export class GuardUnreachableError extends Error {
  /**
   * What a non-2xx answer said: the parsed JSON (`{ error: { code, message } }` from Baret's
   * own server), the text when it is not JSON, null when there is none. For reading and
   * logging only. Whatever it says, the caller does not sign.
   */
  public readonly body: unknown;

  constructor(
    message: string,
    public readonly status: number | null = null,
    options?: { cause?: unknown; body?: unknown },
  ) {
    super(message, options);
    this.name = "GuardUnreachableError";
    this.body = options?.body ?? null;
  }
}

/**
 * The answer is not shown to be Baret's (TB.7). A GuardUnreachableError, so code that
 * already treats that as Blocked does the same here.
 */
export class VerdictNotSignedError extends GuardUnreachableError {
  constructor(public readonly problem: AttestationProblem) {
    super(`the verdict is not signed by a key you trust (${problem})`, 200);
    this.name = "VerdictNotSignedError";
  }
}

export interface TransactionGuardOptions {
  /** The Baret server, e.g. https://api.baret.example. No default on purpose. */
  baseUrl: string;
  apiKey?: string;
  /**
   * Baret's public keys (Ed25519, hex) you got from somewhere other than `baseUrl`. When
   * set, `evaluate` asks for a signed verdict and throws VerdictNotSignedError for a `safe`
   * or `caution` none of them signed for exactly this request. An empty list trusts no key.
   */
  attestationKeys?: readonly string[];
  timeoutMs?: number;
  fetch?: typeof globalThis.fetch;
}

/**
 * Asks the Baret server for a verdict.
 *
 * Fail-closed: when the server cannot be reached, times out or returns a body that does
 * not match the contract, `evaluate` throws GuardUnreachableError. The caller treats that as
 * Blocked ("Can't reach Baret"). A request off the schema throws a ZodError before anything
 * is sent.
 */
export class TransactionGuard {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof globalThis.fetch;

  constructor(private readonly options: TransactionGuardOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  async evaluate(request: AnalyzeRequest): Promise<Verdict> {
    const keys = this.options.attestationKeys;
    const parsed = analyzeRequestSchema.parse(request);
    if (!keys) return this.call("POST", "/v1/analyze", parsed, verdictSchema);
    // As it goes over the wire, which is what Baret hashes.
    const body: unknown = JSON.parse(JSON.stringify({ ...parsed, attest: true }));
    let answer: unknown;
    const verdict = await this.call("POST", "/v1/analyze", body, {
      safeParse(input) {
        answer = input;
        return verdictSchema.safeParse(input);
      },
    });
    if (verdict.decision !== "blocked") {
      const problem = await attestationProblem(body, answer, keys);
      if (problem) throw new VerdictNotSignedError(problem);
      // A key's policy replaces the request's. Without a key of ours, whoever stands between
      // added theirs, and with it rules we never chose.
      if (!this.options.apiKey && verdict.sources.some((s) => s.name === "key-policy")) {
        throw new VerdictNotSignedError("policy");
      }
    }
    return verdict;
  }

  /**
   * Asks the key's owner to approve one x402 payment above their `approveAbove` (TB.24g).
   * Baret sends the owner a one-time link; the agent never sees it. Needs a managed key.
   * Throws GuardUnreachableError when the request could not be opened (no channel to the
   * owner yet: 503 `approval_unavailable`; too many waiting: 429 `approvals_waiting`).
   */
  async requestApproval(payment: PaymentContext): Promise<ApprovalView> {
    const body = { payment: paymentContextSchema.parse(payment) };
    return this.call("POST", "/v1/approvals", body, approvalViewSchema);
  }

  /** Where an approval request stands. */
  async approval(id: string): Promise<ApprovalView> {
    return this.call(
      "GET",
      `/v1/approvals/${encodeURIComponent(id)}`,
      undefined,
      approvalViewSchema,
    );
  }

  /** The assets this managed key may pay x402 in, from the policy its owner bound to it. */
  async keyPolicy(chain: Caip2): Promise<KeyPolicyView> {
    return this.call(
      "GET",
      `/v1/key/policy?chain=${encodeURIComponent(chain)}`,
      undefined,
      keyPolicyViewSchema,
    );
  }

  private async call<T>(
    method: "GET" | "POST",
    path: string,
    body: unknown,
    schema: Schema<T>,
  ): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    if (this.options.apiKey) headers["x-api-key"] = this.options.apiKey;

    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 15_000),
      });
    } catch (cause) {
      throw new GuardUnreachableError("Baret did not answer", null, { cause });
    }
    if (!res.ok) {
      throw new GuardUnreachableError(`Baret answered ${res.status}`, res.status, {
        body: await errorBody(res),
      });
    }
    const parsed = schema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) {
      throw new GuardUnreachableError("Baret answered with an unexpected body", res.status, {
        cause: parsed.error,
      });
    }
    return parsed.data;
  }
}

/** What `call` needs of a zod schema, without a zod dependency of its own. */
interface Schema<T> {
  safeParse(input: unknown): { success: true; data: T } | { success: false; error: unknown };
}

async function errorBody(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => "");
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Whether a verdict lets the caller sign without asking anyone. */
export function isSafe(verdict: Verdict): boolean {
  return verdict.decision === "safe";
}

/** Whether a verdict lets a person sign after reading the findings. */
export function isSignable(verdict: Verdict): boolean {
  return verdict.decision !== "blocked";
}

/** Why a verdict may no longer be signed on. */
export type VerdictRefusal = "expired" | "wrong_chain";

/**
 * Whether a verdict can still be signed on: null when it can, the reason when it cannot.
 * `chain` is the chain the caller is about to sign for; `now` is Unix seconds.
 *
 * Call it right before signing, and again when a person took time to confirm.
 */
export function verdictRefusal(
  verdict: Verdict,
  expected: { chain: Caip2; now?: number },
): VerdictRefusal | null {
  if (verdict.chain !== expected.chain) return "wrong_chain";
  const now = expected.now ?? Math.floor(Date.now() / 1000);
  if (!(now < verdict.expiresAt)) return "expired";
  return null;
}
