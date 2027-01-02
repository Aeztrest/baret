import { z } from "zod";
import { attestationSchema } from "./attestation.js";
import { allowanceSchema, balanceChangeSchema } from "./effects.js";
import { FINDING_CODES, SEVERITIES } from "./findings.js";
import { caip2Schema, caip10Schema, caip19Schema } from "./ids.js";
import { guardPolicySchema, POLICY_FIELDS } from "./policy.js";
import { policyChangesSchema } from "./policy-changes.js";
import { POLICY_TEMPLATE_NAMES } from "./policy-templates.js";
import { baseUnitsSchema } from "./units.js";

// ---------------------------------------------------------------------------
// Request: POST /v1/analyze (docs/architecture/api.md §2)

/** A past agent payment, for the rolling hourly and daily caps. */
export const spendRecordSchema = z
  .object({
    asset: caip19Schema,
    amount: baseUnitsSchema,
    /** Unix seconds. */
    timestamp: z.number().int().nonnegative(),
  })
  .strict();

/** What the merchant's 402 answer asked for. */
export const paymentRequirementsSchema = z
  .object({
    scheme: z.string().min(1),
    network: caip2Schema,
    /** The payee in the family's native address form. */
    payTo: z.string().min(1),
    asset: caip19Schema,
    amount: baseUnitsSchema,
    memo: z.string().nullable().optional(),
    facilitator: z.url().optional(),
    /**
     * The account the 402 says will settle (`extra.facilitatorAddress`; x402 `upto` names
     * it). A payment that lets another one settle is `X402_FACILITATOR_MISMATCH`.
     */
    facilitatorAddress: z.string().min(1).max(128).optional(),
  })
  .strict();

export const paymentContextSchema = z
  .object({
    origin: z.url(),
    requirements: paymentRequirementsSchema,
    /** Payments in the last 24 hours. Required when an hourly or daily cap is set. */
    spendHistory: z.array(spendRecordSchema).optional(),
    /**
     * Accounts this payer paid at this origin on this network before (the caller's record,
     * TB.24c); a payee not among them is `X402_PAYEE_CHANGED`. A managed key's own ledger
     * replaces it.
     */
    previousPayees: z.array(z.string().min(1).max(128)).max(100).optional(),
    /**
     * x402 `upto` through EIP-3009 (EVM): the payload's `salt`. The signed message names the
     * x402 proxy as its receiver and the payee only inside its nonce, a hash of the terms
     * and this salt; without it Baret reads a payment to the proxy.
     */
    salt: z
      .string()
      .regex(/^0x[0-9a-fA-F]{64}$/)
      .optional(),
    /**
     * The seller's signed offer for this payment as its 402 sent it (x402 `offer-receipt`,
     * TB.24b-2). Baret checks the signature, the terms and that the key is the site's;
     * one that does not vouch for the payment is `X402_OFFER_INVALID`.
     */
    signedOffer: z
      .object({
        format: z.string().min(1).max(32),
        signature: z.string().min(1).max(8192),
        payload: z.unknown().optional(),
      })
      .optional(),
    /**
     * The owner's approval this payment asks to use (TB.24g), from `POST /v1/approvals`.
     * Only a reference: the API checks it against its store and the engine trusts the API's
     * word, never this field.
     */
    approval: z.uuid().optional(),
  })
  .strict();

export const analyzeRequestSchema = z
  .object({
    chain: caip2Schema,
    /** The family payload (transaction, message, auth entry). The family adapter validates it. */
    request: z.unknown(),
    policy: guardPolicySchema.optional(),
    policyTemplate: z.enum(POLICY_TEMPLATE_NAMES).optional(),
    /** Single rules changed on top of the template (Balanced when none is named). */
    policyChanges: policyChangesSchema.optional(),
    /** Whose balances the loss rules protect. Defaults to the signer. */
    account: caip10Schema.optional(),
    payment: paymentContextSchema.optional(),
    /**
     * The site the wallet or agent is talking to (https://app.example). A sign-in message
     * for any other site is blocked (TB.4); without it, a sign-in message is a caution.
     */
    origin: z.url().optional(),
    integratorRequestId: z.string().max(128).optional(),
    /**
     * Ask Baret to sign the verdict (TB.7). Asked for, not always sent: clients from before
     * it refuse a verdict with a field they do not know.
     */
    attest: z.boolean().optional(),
  })
  .strict()
  .refine((r) => r.request !== undefined && r.request !== null, {
    message: "`request` is required",
    path: ["request"],
  })
  .refine((r) => r.policy === undefined || r.policyTemplate === undefined, {
    message: "send `policy` or `policyTemplate`, not both",
  })
  .refine((r) => r.policy === undefined || r.policyChanges === undefined, {
    message: "`policyChanges` go with a template; change the full `policy` itself",
  });

/**
 * What a managed key may read of the policy its owner bound to it (TB.24h-2): only the
 * assets it may pay x402 in, so an agent can choose an entry that will be allowed. The caps
 * and pins are not told: a verdict says when one is met.
 */
export const keyPolicyViewSchema = z
  .object({
    chain: caip2Schema,
    /** Whether the owner bound a policy to this key on this chain. */
    bound: z.boolean(),
    /** `core.x402.allowedAssets` of that policy, in the owner's order; null: none bound. */
    allowedAssets: z.array(caip19Schema).nullable(),
  })
  .strict();
export type KeyPolicyView = z.infer<typeof keyPolicyViewSchema>;

export type SpendRecord = z.infer<typeof spendRecordSchema>;

/**
 * What Baret's own ledger says before one x402 payment of a managed key is judged
 * (ADR-0023). The API reads it from the store; it is never part of the request.
 */
export type PaymentLedger =
  | {
      status: "ok";
      spendHistory: SpendRecord[];
      paidBefore: boolean;
      /** Payees the key paid at this origin on this network, lower-cased (TB.24c). */
      originPayees: string[];
    }
  | { status: "unavailable" };
export type PaymentRequirements = z.infer<typeof paymentRequirementsSchema>;
export type PaymentContext = z.infer<typeof paymentContextSchema>;
export type AnalyzeRequest = z.infer<typeof analyzeRequestSchema>;

// ---------------------------------------------------------------------------
// Response: the Verdict (docs/architecture/engine.md §6)

export const DECISIONS = ["safe", "caution", "blocked"] as const;
export type Decision = (typeof DECISIONS)[number];

export const findingSchema = z
  .object({
    code: z.enum(FINDING_CODES),
    severity: z.enum(SEVERITIES),
    /** Values the sentence for this code interpolates; the sentence lives in @baret/content. */
    values: z.record(z.string(), z.string()),
    /** Whether this finding alone blocks under the policy that was applied. */
    blocking: z.boolean(),
    details: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

/**
 * A rule that blocked: "Requested {actual}. Your rule allows {limit}." `rule` is null for a
 * fail-closed finding no rule can turn off (an unreadable signature, an unreadable 402).
 */
export const firedRuleSchema = z
  .object({
    rule: z.enum(POLICY_FIELDS).nullable(),
    code: z.enum(FINDING_CODES),
    limit: z.string().nullable(),
    actual: z.string().nullable(),
  })
  .strict();

export const suggestionSchema = z
  .object({ code: z.enum(FINDING_CODES), values: z.record(z.string(), z.string()) })
  .strict();

export const sourceStatusSchema = z
  .object({
    /** Provider name, e.g. "reputation-registry", "nansen". */
    name: z.string().regex(/^[a-z0-9-]+$/),
    /** skipped: no rule in this policy needed it. */
    status: z.enum(["ok", "unavailable", "skipped"]),
  })
  .strict();

export const SIMULATION_MODES = ["trace", "preflight", "speculative", "none"] as const;

export const verdictSchema = z
  .object({
    decision: z.enum(DECISIONS),
    findings: z.array(findingSchema),
    firedRules: z.array(firedRuleSchema),
    suggestions: z.array(suggestionSchema),
    confidence: z.enum(["high", "medium", "low"]),
    estimatedChanges: z.array(balanceChangeSchema),
    allowances: z.array(allowanceSchema),
    sources: z.array(sourceStatusSchema),
    chain: caip2Schema,
    /** The chain state the verdict was computed against. */
    pinnedAt: z
      .object({ kind: z.enum(["block", "ledger", "state-root"]), value: z.string() })
      .strict()
      .nullable(),
    /** Unix seconds. A signer refuses an expired verdict. */
    expiresAt: z.number().int().nonnegative(),
    meta: z
      .object({
        requestId: z.string(),
        engineVersion: z.string(),
        adapterVersion: z.string(),
        simulation: z.enum(SIMULATION_MODES),
        /** ISO-8601. */
        analyzedAt: z.string(),
        integratorRequestId: z.string().optional(),
      })
      .strict(),
    /** Baret's signature, when the request asked for it and the decision is not blocked. */
    attestation: attestationSchema.optional(),
  })
  .strict()
  .refine((v) => (v.decision === "safe") === (v.findings.length === 0), {
    message: "safe means no findings, and no findings means safe",
  })
  .refine((v) => (v.decision === "blocked") === v.findings.some((f) => f.blocking), {
    message: "blocked exactly when at least one finding blocks",
  })
  .refine((v) => !(v.decision === "blocked" && v.attestation), {
    message: "a blocked verdict is never signed",
  });

export type Finding = z.infer<typeof findingSchema>;
export type FiredRule = z.infer<typeof firedRuleSchema>;
export type Suggestion = z.infer<typeof suggestionSchema>;
export type SourceStatus = z.infer<typeof sourceStatusSchema>;
export type SimulationMode = (typeof SIMULATION_MODES)[number];
export type Verdict = z.infer<typeof verdictSchema>;

// ---------------------------------------------------------------------------
// Owner approval of one x402 payment (TB.24g; docs/architecture/api.md §6)

/** An owner approval request as the agent sees it: never its token. */
export const approvalViewSchema = z.object({
  id: z.uuid(),
  status: z.enum(["pending", "approved", "rejected", "expired", "used"]),
  /** ISO-8601: when a pending request lapses. */
  expiresAt: z.string(),
  terms: z.object({
    chain: z.string(),
    asset: z.string(),
    payTo: z.string(),
    amount: z.string(),
    origin: z.string(),
    scheme: z.string(),
  }),
});
export type ApprovalView = z.infer<typeof approvalViewSchema>;
