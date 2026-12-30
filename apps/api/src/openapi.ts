import {
  analyzeRequestSchema,
  CONFIDENCES,
  DECISIONS,
  FINDING_CODES,
  POLICY_TEMPLATE_NAMES,
  SEVERITIES,
  THREAT_CLASSES,
  verdictSchema,
} from "@baret/core";
import { ENGINE_VERSION } from "@baret/engine";
import { z } from "zod";
import { explainAnswerSchema, explainRequestSchema } from "./explain.js";

/**
 * The public API as OpenAPI 3.1 (`GET /v1/openapi.json`). Request and verdict schemas are
 * generated from the same Zod schemas the engine validates with; the other answers are
 * described here and checked against real answers in the tests (store.test.ts), so the
 * document cannot drift from the code unnoticed.
 *
 * Left out on purpose: the sign-in and account routes (the site's own, cookie-based), the
 * Agent Market webhook (one partner's signed callback).
 */

const errorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});

const countsByCode = z.object({
  code: z.enum(FINDING_CODES),
  named: z.number().int(),
  blocking: z.number().int(),
});

export const responseSchemas = {
  Explanation: explainAnswerSchema,
  Error: errorSchema,
  Chains: z.object({
    chains: z.array(
      z.object({
        chain: z.string(),
        family: z.string(),
        name: z.string(),
        network: z.string(),
        nativeAsset: z.unknown(),
        usdc: z.unknown(),
        features: z.unknown(),
      }),
    ),
  }),
  Usage: z.object({
    key: z.object({ prefix: z.string(), label: z.string() }),
    plan: z.object({
      name: z.string(),
      monthlyChecks: z.number().int().nullable(),
      perMinute: z.number().int().nullable(),
      usedThisMonth: z.number().int(),
      resetsAt: z.iso.datetime(),
    }),
    days: z.number().int(),
    total: z.number().int(),
    usage: z.array(z.object({ day: z.string(), chain: z.string(), checks: z.number().int() })),
    lookups: z.object({
      total: z.number().int(),
      usage: z.array(
        z.object({
          day: z.string(),
          route: z.enum(["reputation", "threats", "threats_stats"]),
          lookups: z.number().int(),
        }),
      ),
    }),
  }),
  Reputation: z.object({
    chain: z.string(),
    address: z.string(),
    seen: z.object({
      named: z.number().int(),
      blocking: z.number().int(),
      callers: z.number().int(),
      firstSeen: z.iso.datetime().nullable(),
      lastSeen: z.iso.datetime().nullable(),
      codes: z.array(countsByCode),
    }),
    live: z.object({
      status: z.enum(["ok", "unsupported", "unavailable"]),
      signals: z.array(
        z.object({
          code: z.enum(FINDING_CODES),
          values: z.record(z.string(), z.string()),
          details: z.record(z.string(), z.unknown()).optional(),
        }),
      ),
      facts: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
      sources: z.array(
        z.object({ name: z.string(), status: z.enum(["ok", "unavailable", "skipped"]) }),
      ),
    }),
  }),
  Codes: z.object({
    codes: z.array(
      z.object({
        code: z.enum(FINDING_CODES),
        severity: z.enum(SEVERITIES),
        rule: z.enum(["toggle", "threshold", "failClosed", "warning"]),
        families: z.union([z.literal("all"), z.array(z.string())]),
        threat: z
          .object({
            class: z.enum(THREAT_CLASSES),
            indicatorKeys: z.array(z.string()),
            curated: z.boolean(),
          })
          .nullable(),
      }),
    ),
    threatClasses: z.array(z.object({ class: z.enum(THREAT_CLASSES), codes: z.array(z.string()) })),
    confidence: z.object({ highCallers: z.number().int(), mediumCallers: z.number().int() }),
  }),
  ThreatPage: z.object({
    indicators: z.array(
      z.object({
        chain: z.string(),
        address: z.string(),
        classes: z.array(z.enum(THREAT_CLASSES)),
        confidence: z.enum(CONFIDENCES),
        seen: z.object({
          named: z.number().int(),
          blocking: z.number().int(),
          callers: z.number().int(),
          firstSeen: z.iso.datetime(),
          lastSeen: z.iso.datetime(),
        }),
        codes: z.array(countsByCode.extend({ class: z.enum(THREAT_CLASSES).nullable() })),
      }),
    ),
    nextCursor: z.string().nullable(),
  }),
  ThreatStats: z.object({
    days: z.number().int(),
    since: z.iso.datetime(),
    until: z.iso.datetime(),
    findings: z.number().int(),
    indicators: z.number().int(),
    byClass: z.array(
      z.object({
        class: z.enum(THREAT_CLASSES),
        findings: z.number().int(),
        codes: z.array(z.string()),
      }),
    ),
    byCode: z.array(
      z.object({
        code: z.string(),
        class: z.enum(THREAT_CLASSES).nullable(),
        findings: z.number().int(),
        indicators: z.number().int(),
      }),
    ),
    byChain: z.array(
      z.object({ chain: z.string(), findings: z.number().int(), indicators: z.number().int() }),
    ),
    perDay: z.array(
      z.object({
        day: z.string(),
        code: z.string(),
        class: z.enum(THREAT_CLASSES).nullable(),
        findings: z.number().int(),
      }),
    ),
  }),
} as const;

const json = (schema: z.ZodType, io: "input" | "output" = "output") => {
  const { $schema: _drop, ...rest } = z.toJSONSchema(schema, {
    target: "draft-2020-12",
    unrepresentable: "any",
    io,
  }) as Record<string, unknown>;
  return rest;
};

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const ok = (name: string, description: string) => ({
  description,
  content: { "application/json": { schema: ref(name) } },
});
const err = (description: string) => ({
  description,
  content: { "application/json": { schema: ref("Error") } },
});
const rateHeaders = {
  "x-ratelimit-limit": { schema: { type: "integer" }, description: "Requests allowed this minute" },
  "x-ratelimit-remaining": {
    schema: { type: "integer" },
    description: "Requests left this minute",
  },
  "x-ratelimit-reset": {
    schema: { type: "integer" },
    description: "Seconds until the minute resets",
  },
  "x-request-id": { schema: { type: "string" }, description: "Quote it to support" },
};
const common = {
  "400": err("invalid_request: the query or body is off the schema (`details.path` when known)"),
  "401": err("unauthorized: a key is needed, or the key sent is unknown or revoked"),
  "429": err("rate_limited (per key or per IP, `retry-after` header)"),
  "503": err(
    "store_unavailable, ledger_busy or rpc_unavailable: no answer. Treat as Blocked, never as Safe",
  ),
};
const q = (
  name: string,
  description: string,
  schema: Record<string, unknown>,
  required = false,
) => ({
  name,
  in: "query",
  required,
  description,
  schema,
});
const CHAIN = {
  type: "string",
  pattern: "^[-a-z0-9]{3,8}:[-_a-zA-Z0-9]{1,32}$",
  examples: ["eip155:1"],
};
const feedFilters = [
  q("chain", "CAIP-2 chain id", CHAIN),
  q("include", "`own`: also Baret's own calls and demo sites (owner keys only)", { enum: ["own"] }),
];

export function openApiDocument(serverUrl: string): Record<string, unknown> {
  return {
    openapi: "3.1.0",
    info: {
      title: "Baret API",
      version: ENGINE_VERSION,
      summary:
        "Pre-sign transaction security for wallets, dApps and AI agents, and the threat data it yields.",
      description: [
        "Baret decodes and simulates a transaction before it is signed, runs risk detectors over what it would do, applies the caller's policy and answers `safe`, `caution` or `blocked` with codes and values.",
        "Any answer that is not a verdict (an error, a timeout) must be treated as Blocked.",
        "Answers carry codes, never sentences: `GET /v1/codes` lists every code, and https://usebaret.com/docs has the words.",
        "The API reads mainnets and testnets: `GET /v1/chains` lists them. The spending limits on chain are demos with small limits.",
      ].join("\n\n"),
      contact: { name: "Baret", url: "https://usebaret.com/docs" },
    },
    servers: [{ url: serverUrl }],
    security: [{ apiKey: [] }],
    tags: [
      { name: "Checks", description: "Verdicts before signing" },
      { name: "Data", description: "Reputation, the threat feed and the code catalogue" },
      { name: "Account", description: "The calling key's own usage" },
      { name: "Service", description: "Health and the served chains" },
    ],
    paths: {
      "/v1/analyze": {
        post: {
          tags: ["Checks"],
          operationId: "analyze",
          summary: "Check one transaction or message before it is signed",
          description:
            "`request` is the family's payload (EVM call, NEAR transaction, signed message); examples per family are on /docs. Send `policy` or `policyTemplate`, not both. `attest: true` asks for a signed verdict (`attestation`; never on `blocked`), else 503 attestation_unavailable; the public key is at /.well-known/baret-keys.json.",
          requestBody: {
            required: true,
            content: { "application/json": { schema: ref("AnalyzeRequest") } },
          },
          responses: {
            "200": { ...ok("Verdict", "The verdict"), headers: rateHeaders },
            ...common,
            "429": err(
              "rate_limited, or monthly_limit when the key's plan quota for the month is used up",
            ),
          },
        },
      },
      "/v1/explain": {
        post: {
          tags: ["Checks"],
          operationId: "explain",
          summary: "One of your recent verdicts in plain words, written by a language model",
          description:
            "`requestId` is the verdict's `meta.requestId`. The decision is copied from the verdict; the model gets the finding codes and Baret's sentences for them, never the request. Show the verdict from `/v1/analyze`, with or without this answer.",
          requestBody: {
            required: true,
            content: { "application/json": { schema: ref("ExplainRequest") } },
          },
          responses: {
            "200": { ...ok("Explanation", "The explanation"), headers: rateHeaders },
            ...common,
            "404": err("verdict_unknown: not your verdict, or no longer held"),
            "422": err("nothing_to_explain: the verdict has no findings"),
            "503": err("explain_unavailable: no model, no answer, or the day's limit is reached"),
          },
        },
      },
      "/v1/reputation": {
        get: {
          tags: ["Data"],
          operationId: "reputation",
          summary: "What Baret's checks have seen of one address",
          description:
            'Never a verdict: an address never seen is all zeros and nulls, which is not "safe".',
          parameters: [
            q("chain", "CAIP-2 chain id", CHAIN, true),
            q(
              "address",
              "Address or contract, as the chain writes it",
              { type: "string", maxLength: 200 },
              true,
            ),
          ],
          responses: { "200": ok("Reputation", "Sightings by code"), ...common },
        },
      },
      "/v1/threats": {
        get: {
          tags: ["Data"],
          operationId: "threats",
          summary: "The threat feed: indicators customers' checks flagged",
          description:
            "Newest first. Pass `nextCursor` back as `cursor` until it is null. Needs an owner key or a plan with the feed (else 403 plan_required). NDJSON and CSV carry the cursor in `x-next-cursor`.",
          parameters: [
            ...feedFilters,
            q("class", "Comma list of threat classes", {
              type: "string",
              examples: ["allowance-phishing,drainer"],
            }),
            q("code", "Comma list of indicator codes", { type: "string" }),
            q("since", "Only sightings from this time on (ISO 8601 with offset)", {
              type: "string",
              format: "date-time",
            }),
            q("minConfidence", "Lowest confidence to list", { enum: [...CONFIDENCES] }),
            q("limit", "Indicators per page", {
              type: "integer",
              minimum: 1,
              maximum: 1000,
              default: 100,
            }),
            q("cursor", "From the previous page", { type: "string" }),
            q("format", "Answer format", { enum: ["json", "ndjson", "csv"], default: "json" }),
          ],
          responses: {
            "200": {
              description: "One page of indicators",
              headers: {
                "x-next-cursor": { schema: { type: "string" }, description: "NDJSON and CSV" },
              },
              content: {
                "application/json": { schema: ref("ThreatPage") },
                "application/x-ndjson": { schema: { type: "string" } },
                "text/csv": { schema: { type: "string" } },
              },
            },
            "403": err("plan_required or owner_only"),
            ...common,
          },
        },
      },
      "/v1/threats/stats": {
        get: {
          tags: ["Data"],
          operationId: "threatStats",
          summary: "Threat counts per class, code, chain and UTC day",
          parameters: [
            ...feedFilters,
            q("days", "Window in days", { type: "integer", minimum: 1, maximum: 365, default: 30 }),
          ],
          responses: {
            "200": ok("ThreatStats", "Counts"),
            "403": err("plan_required or owner_only"),
            ...common,
          },
        },
      },
      "/v1/codes": {
        get: {
          tags: ["Data"],
          operationId: "codes",
          summary: "Every finding code, its severity, policy rule and threat class",
          security: [],
          responses: { "200": ok("Codes", "The catalogue") },
        },
      },
      "/v1/usage": {
        get: {
          tags: ["Account"],
          operationId: "usage",
          summary:
            "The calling key's plan, limits, checks per day and chain, and data reads per day and route",
          parameters: [
            q("days", "Days back", { type: "integer", minimum: 1, maximum: 90, default: 30 }),
          ],
          responses: {
            "200": ok("Usage", "Usage"),
            ...common,
            "400": err("managed_key_required: owner keys and open calls are not counted"),
          },
        },
      },
      "/v1/key/policy": {
        get: {
          tags: ["Account"],
          operationId: "keyPolicy",
          summary:
            "The assets the calling key may pay x402 in, from the policy its owner bound on this chain: `{ chain, bound, allowedAssets }` (`allowedAssets` null: no policy bound)",
          parameters: [{ ...q("chain", "CAIP-2 chain id", { type: "string" }), required: true }],
          responses: {
            "200": { description: "The assets" },
            ...common,
            "400": err("managed_key_required or invalid_request"),
            "503": err("store_unavailable"),
          },
        },
      },
      "/v1/approvals": {
        post: {
          tags: ["Checks"],
          operationId: "requestApproval",
          summary:
            "Ask the key's owner to approve one x402 payment above their `approveAbove` (TB.24g). Body: `{ payment }` as in /v1/analyze. Answer 201: `{ id, status, expiresAt, terms }`; the owner gets a one-time link, the caller never does",
          responses: {
            "201": { description: "Waiting for the owner" },
            ...common,
            "403": err("managed_key_required: approvals belong to a managed key"),
            "429": err("approvals_waiting: too many requests wait for the owner, or rate_limited"),
            "503": err("approval_unavailable (no channel reaches the owner) or store_unavailable"),
          },
        },
      },
      "/v1/approvals/{id}": {
        get: {
          tags: ["Checks"],
          operationId: "approval",
          summary:
            "One approval of the calling key: `{ id, status: pending | approved | rejected | expired | used, expiresAt, terms }`. Approved: send its id as `payment.approval` to /v1/analyze, once",
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          ],
          responses: {
            "200": { description: "The approval" },
            ...common,
            "403": err("managed_key_required"),
            "404": err("not_found: no approval with this id for this key"),
          },
        },
      },
      "/v1/chains": {
        get: {
          tags: ["Service"],
          operationId: "chains",
          summary: "The chains this deployment serves and what each can do",
          responses: { "200": ok("Chains", "Chains") },
        },
      },
      "/v1/policy/templates": {
        get: {
          tags: ["Checks"],
          operationId: "policyTemplates",
          summary: `The policy templates (${POLICY_TEMPLATE_NAMES.join(", ")}) filled for one chain`,
          parameters: [q("chain", "CAIP-2 chain id", CHAIN, true)],
          responses: {
            "200": { description: "Templates by name" },
            "400": err("chain_unsupported"),
          },
        },
      },
      "/health": {
        get: {
          tags: ["Service"],
          operationId: "health",
          summary: "Liveness and the running build",
          security: [],
          responses: { "200": { description: "Up" } },
        },
      },
      "/health/ready": {
        get: {
          tags: ["Service"],
          operationId: "ready",
          summary: "Ready when every served chain and the store answer",
          security: [],
          responses: { "200": { description: "Ready" }, "503": { description: "Not ready" } },
        },
      },
      "/v1/openapi.json": {
        get: {
          tags: ["Service"],
          operationId: "openapi",
          summary: "This document",
          security: [],
          responses: { "200": { description: "OpenAPI 3.1" } },
        },
      },
    },
    components: {
      securitySchemes: {
        apiKey: {
          type: "apiKey",
          in: "header",
          name: "x-api-key",
          description: "Create keys at https://usebaret.com/account",
        },
      },
      schemas: {
        AnalyzeRequest: json(analyzeRequestSchema, "input"),
        ExplainRequest: json(explainRequestSchema, "input"),
        Verdict: {
          ...json(verdictSchema),
          description: `decision is one of ${DECISIONS.join(", ")}: safe means no findings; blocked exactly when a finding blocks.`,
        },
        ...Object.fromEntries(Object.entries(responseSchemas).map(([name, s]) => [name, json(s)])),
      },
    },
  };
}
