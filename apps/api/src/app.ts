import { createHash, randomUUID } from "node:crypto";
import { policyContext } from "@baret/chains";
import {
  analyzeRequestSchema,
  type ChainConfig,
  type ChainHealth,
  ChainUnavailableError,
  ChainUnsupportedError,
  caip2Schema,
  createPolicy,
  guardPolicySchema,
  InvalidRequestError,
  type PaymentLedger,
  POLICY_TEMPLATE_NAMES,
  paymentContextSchema,
} from "@baret/core";
import type { Engine } from "@baret/engine";
import { appliedPolicy, ENGINE_VERSION } from "@baret/engine";
import {
  type ApiKeyOwner,
  type LedgerView,
  type LookupRoute,
  MAX_USAGE_DAYS,
  nextMonthStart,
  type RecordOutcome,
  type Store,
} from "@baret/store";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";
import {
  APPROVAL_OWNER_PREFIX,
  type ApprovalDeps,
  approvalTerms,
  approvalTermsHash,
  registerApprovals,
} from "./approvals.js";
import type { VerdictSigner } from "./attest.js";
import { ACCOUNT_PREFIX, AUTH_PREFIX, type AuthDeps, registerAuth } from "./auth.js";
import {
  BILLING_WEBHOOK_PATH,
  type BillingWebhookDeps,
  registerBillingWebhook,
} from "./billing.js";
import { type CapAlertDeps, sendCapAlert } from "./cap-alert.js";
import { clientOf, viaEdge } from "./client.js";
import type { ApiConfig } from "./config.js";
import { type ErrorTracker, trackLogged } from "./error-tracking.js";
import { EXPLAIN_PATH, type Explainer, registerExplain } from "./explain.js";
import { KeyTurns } from "./key-turns.js";
import { MARKET_WEBHOOK_PATH, type MarketWebhookDeps, registerMarketWebhook } from "./market.js";
import { openApiDocument } from "./openapi.js";
import { StoreNotReadyError } from "./store-gate.js";
import { registerThreats, type ThreatDeps } from "./threats.js";

/** Live checks one visitor of the site may run a minute without a key. */
const SITE_DEMO_PER_MINUTE = 20;

export interface ApiDeps {
  config: Pick<
    ApiConfig,
    "logLevel" | "apiKeys" | "corsOrigins" | "rateLimitPerMinute" | "proxyTrust"
  >;
  engine: Engine;
  /** Health of one served chain (the family adapter's `health`). */
  health: (chain: ChainConfig) => Promise<ChainHealth>;
  /** Where logged errors also go (ADR-0033); absent: only the log has them. */
  tracker?: ErrorTracker | null;
  /** The commit this build came from, when the host says (Render: RENDER_GIT_COMMIT). */
  commit?: string | null;
  /** NEAR Agent Market webhook (TN.13); absent: the route does not exist. */
  market?: MarketWebhookDeps | null;
  /** Paddle's webhook (TP.10); absent: the route does not exist. */
  billing?: BillingWebhookDeps | null;
  /** GitHub sign-in and the developer's own keys (ADR-0018); absent: the routes do not exist. */
  auth?: AuthDeps | null;
  /** Signs verdicts for the requests that ask (TB.7); absent: asking answers 503. */
  signer?: VerdictSigner | null;
  /** The code catalogue, threat feed and trends (TP.12); absent: the routes do not exist. */
  threats?: ThreatDeps | null;
  /** Owner approval of x402 payments (TB.24g); absent: the routes do not exist. */
  approvals?: ApprovalDeps | null;
  /** E-mails a key's owner when spending nears a daily cap (TB.24g-4); absent: no alerts. */
  capAlerts?: CapAlertDeps | null;
  /** Puts verdicts into plain words (ADR-0034); absent: /v1/explain answers 503. */
  explainer?: Explainer | null;
  /** The Postgres store (ADR-0016); absent: the API keeps no state. */
  store?: Pick<
    Store,
    | "ping"
    | "findApiKey"
    | "countCheck"
    | "usageOf"
    | "countLookup"
    | "lookupsOf"
    | "logCheck"
    | "quotaUsage"
    | "reputationOf"
    | "ledgerView"
    | "recordPayment"
    | "keyPolicy"
    | "approvalUsable"
    | "consumeApproval"
  > | null;
  /**
   * Log every /v1/analyze call to the store (TP.5, ADR-0016). Off in production until the
   * privacy review (TP.13); the composition root decides.
   */
  checkLog?: boolean;
}

/** Times a payment is judged again when other payments of its key keep being counted (TB.3d). */
const LEDGER_RETRIES = 4;

/** Who sent a request: an owner key (BARET_API_KEYS), a managed key, or nobody (open API). */
export type Caller = { kind: "owner" } | ({ kind: "managed" } & ApiKeyOwner);

declare module "fastify" {
  interface FastifyRequest {
    caller: Caller | null;
    /** The site's live check and its explanation: no key, each on its own small budget. */
    siteDemo: boolean;
    /** How a /v1/analyze call ended, for the daily counts; null: no verdict. */
    decision: "safe" | "caution" | "blocked" | null;
  }
}

/** Whose verdict this is, so only its caller can have it explained. */
const verdictOwner = (req: { caller: Caller | null; siteDemo: boolean }): string =>
  req.caller?.kind === "managed"
    ? `key:${req.caller.id}`
    : req.caller
      ? "owner"
      : req.siteDemo
        ? "site"
        : "open";

/** The API's one error envelope (docs/architecture/api.md §3). */
export function sendError(
  reply: FastifyReply,
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
) {
  return reply
    .code(status)
    .send({ error: details ? { code, message, details } : { code, message } });
}

function forwardedHops(header: string | string[] | undefined): number {
  const value = Array.isArray(header) ? header.join(",") : (header ?? "");
  return value.split(",").filter((part) => part.trim() !== "").length;
}

export async function buildApp(deps: ApiDeps): Promise<FastifyInstance> {
  const { config, engine } = deps;
  const keyTurns = new KeyTurns();
  const app = Fastify({
    logger: {
      level: config.logLevel,
      ...(deps.tracker ? { hooks: { logMethod: trackLogged(deps.tracker) } } : {}),
    },
    bodyLimit: 256 * 1024,
    // The API sits behind its host's proxy and the sites' rewrites: without this every
    // visitor shares one rate-limit bucket (Metropolis G-01). Which X-Forwarded-For entry
    // is trusted is decided in client.ts from the configured proxy hops.
    trustProxy: true,
    // One id per request, unique across restarts and instances: the x-request-id header,
    // the verdict's meta.requestId and the check log's request_id are the same value.
    genReqId: () => randomUUID(),
  });

  await app.register(cors, {
    origin: config.corsOrigins.length > 0 ? [...config.corsOrigins] : true,
    exposedHeaders: [
      "x-payment-response",
      "x-request-id",
      "x-ratelimit-limit",
      "x-ratelimit-remaining",
      "x-ratelimit-reset",
      "retry-after",
    ],
  });
  // The plugin's check is a route hook, so it runs after the key hook below: a checked managed
  // key is limited on its plan's per_minute (TP.7a), one budget for all keys of an account
  // (TP.7b), everyone else per client IP. Keyed on the checked key, never on the raw header:
  // made-up keys get 401 first.
  // The site's live check needs no key, so it has a small budget of its own per visitor.
  const keyBudget = (req: { caller: Caller | null }) =>
    req.caller?.kind === "managed" ? req.caller : null;
  await app.register(rateLimit, {
    max: (req) =>
      req.siteDemo
        ? Math.min(SITE_DEMO_PER_MINUTE, config.rateLimitPerMinute)
        : (keyBudget(req)?.perMinute ?? config.rateLimitPerMinute),
    // A plan with no per-minute limit (NULL) is not limited.
    allowList: (req) => keyBudget(req)?.perMinute === null,
    timeWindow: "1 minute",
    keyGenerator: (req) => {
      const key = keyBudget(req);
      if (key) return key.accountId ? `account:${key.accountId}` : `key:${key.id}`;
      const client = clientOf(req, config.proxyTrust);
      return req.siteDemo ? `site:${req.url}:${client}` : client;
    },
    errorResponseBuilder: (req, ctx) => {
      const key = keyBudget(req);
      const message = `more than ${ctx.max} requests a minute`;
      return {
        statusCode: 429,
        error: key
          ? {
              code: "rate_limited",
              message,
              details: {
                scope: key.accountId ? "account" : "key",
                plan: key.plan,
                limit: ctx.max,
                retryAfter: ctx.after,
              },
            }
          : { code: "rate_limited", message, details: { scope: "ip", limit: ctx.max } },
      };
    },
  });

  app.setErrorHandler((err, req, reply) => {
    const code = (err as { code?: string }).code;
    if (code === "FST_ERR_CTP_INVALID_JSON_BODY" || code === "FST_ERR_CTP_EMPTY_JSON_BODY") {
      return sendError(reply, 400, "invalid_request", "the body is not JSON");
    }
    if (code === "FST_ERR_CTP_BODY_TOO_LARGE") {
      return sendError(reply, 413, "payload_too_large", "the body is over 256 KiB");
    }
    // The rate limiter's refusal (errorResponseBuilder above). Its status must be set here:
    // sent as it is, the error went out as 200.
    if ((err as { statusCode?: number }).statusCode === 429) {
      return reply.code(429).send({ error: (err as unknown as { error: unknown }).error });
    }
    req.log.error({ err, method: req.method, route: req.routeOptions.url }, "unhandled error");
    // Never forward an internal message to a client.
    return sendError(reply, 500, "internal_error", "the request could not be completed");
  });

  // Every answer is data, never a page. Every answer names its request, for support.
  app.addHook("onSend", async (req, reply) => {
    reply.header("x-request-id", req.id);
    reply.header("x-content-type-options", "nosniff");
    reply.header("x-frame-options", "DENY");
    reply.header("referrer-policy", "no-referrer");
    reply.header("permissions-policy", "camera=(), microphone=(), geolocation=(), payment=()");
    reply.header("content-security-policy", "default-src 'none'; frame-ancestors 'none'");
  });

  /**
   * API keys (TP.3). A key is required when BARET_API_KEYS is set (production always). A key
   * that is sent is always checked, required or not, so a caller is never counted under a key
   * it does not hold: an owner key from BARET_API_KEYS, else a managed key from the store.
   * A store that cannot be read answers 503 (fail-closed): never "unknown", never let through.
   * Two keyless calls are let through: a check the site's edge marked with the shared secret,
   * and its explanation, so the live check on the site works where keys are required.
   * Health stays open for uptime checks; the webhooks are checked by their signatures.
   */
  app.decorateRequest("caller", null);
  app.decorateRequest("siteDemo", false);
  app.decorateRequest("decision", null);
  app.addHook("onRequest", async (req, reply) => {
    if (req.url.startsWith("/health")) return;
    if (deps.market && req.url === MARKET_WEBHOOK_PATH) return;
    if (deps.billing && req.url === BILLING_WEBHOOK_PATH) return;
    // Public reference data, like /docs: the API's description and the code catalogue.
    if (req.url === "/v1/openapi.json") return;
    if (req.url === "/.well-known/baret-keys.json") return;
    if (deps.threats && (req.url === "/v1/codes" || req.url.startsWith("/v1/codes?"))) return;
    // Sign-in and account routes use the session cookie, not an API key (ADR-0018).
    if (deps.auth && (req.url.startsWith(AUTH_PREFIX) || req.url.startsWith(ACCOUNT_PREFIX)))
      return;
    // The owner's approval link: its one-time token is the credential (TB.24g).
    if (deps.approvals && req.url.startsWith(APPROVAL_OWNER_PREFIX)) return;
    const key = req.headers["x-api-key"];
    if (key === undefined) {
      if (config.apiKeys.length === 0) return;
      if (
        req.method === "POST" &&
        (req.url === "/v1/analyze" || req.url === EXPLAIN_PATH) &&
        viaEdge(req, config.proxyTrust)
      ) {
        req.siteDemo = true;
        return;
      }
      return sendError(reply, 401, "unauthorized", "missing or unknown x-api-key");
    }
    if (typeof key === "string" && config.apiKeys.includes(key)) {
      req.caller = { kind: "owner" };
      return;
    }
    if (typeof key === "string" && deps.store) {
      try {
        const owner = await deps.store.findApiKey(key);
        if (owner) {
          req.caller = { kind: "managed", ...owner };
          return;
        }
      } catch (err) {
        req.log.error({ err }, "store unavailable during key lookup");
        return sendError(reply, 503, "store_unavailable", "the key could not be checked");
      }
    }
    return sendError(reply, 401, "unauthorized", "missing or unknown x-api-key");
  });

  /**
   * `forwardedHops`: how many addresses this request's X-Forwarded-For carried — a count,
   * nothing else. It tells an operator how many proxies stand in front of the API on each
   * path, which is what BARET_PROXY_DIRECT_HOPS / _EDGE_HOPS must be set to (T2.11).
   */
  app.get("/health", async (req) => ({
    status: "ok",
    engineVersion: ENGINE_VERSION,
    commit: deps.commit ?? null,
    forwardedHops: forwardedHops(req.headers["x-forwarded-for"]),
    viaEdge: viaEdge(req, config.proxyTrust),
  }));

  /** Ready when every served chain answers as the chain it should be, and the store, if any, answers. */
  app.get("/health/ready", async (_req, reply) => {
    const [chains, storeUp] = await Promise.all([
      Promise.all(
        engine.chains.map(async (chain) => ({ chain: chain.id, ...(await deps.health(chain)) })),
      ),
      deps.store ? deps.store.ping() : Promise.resolve(null),
    ]);
    const store = storeUp === null ? "off" : storeUp ? "ok" : "unreachable";
    const ready =
      chains.length > 0 &&
      chains.every((c) => c.reachable && c.rightChain) &&
      store !== "unreachable";
    return reply
      .code(ready ? 200 : 503)
      .send({ status: ready ? "ready" : "not_ready", chains, store });
  });

  /** This API as OpenAPI 3.1, with the host it was asked on as its server. */
  app.get("/v1/openapi.json", async (req, reply) => {
    reply.header("cache-control", "public, max-age=3600");
    return openApiDocument(`${req.protocol}://${req.host}`);
  });

  /** The public key verdicts are signed with (TB.7, ADR-0027); none: this deployment signs nothing. */
  app.get("/.well-known/baret-keys.json", async () => ({
    keys: deps.signer ? [{ alg: "Ed25519", publicKey: deps.signer.publicKey }] : [],
  }));

  /** The chains this deployment serves and what each can do (chain-adapters.md §6). */
  app.get("/v1/chains", async () => ({
    chains: engine.chains.map((c) => ({
      chain: c.id,
      family: c.family,
      name: c.name,
      network: c.network,
      nativeAsset: c.nativeAsset,
      usdc: c.usdc,
      features: c.features,
    })),
  }));

  /** The three templates, filled for one served chain. */
  app.get<{ Querystring: { chain?: string } }>("/v1/policy/templates", async (req, reply) => {
    const chain = engine.chains.find((c) => c.id === req.query.chain);
    if (!chain) {
      return sendError(reply, 400, "chain_unsupported", "`chain` must be a chain this API serves");
    }
    return {
      chain: chain.id,
      templates: Object.fromEntries(
        POLICY_TEMPLATE_NAMES.map((name) => [name, createPolicy(name, policyContext(chain))]),
      ),
    };
  });

  if (deps.market) await registerMarketWebhook(app, deps.market, sendError);
  if (deps.billing) await registerBillingWebhook(app, deps.billing, sendError);
  if (deps.auth)
    await registerAuth(app, deps.auth, sendError, (req) => clientOf(req, config.proxyTrust));
  if (deps.threats) await registerThreats(app, deps.threats, sendError);
  if (deps.approvals) await registerApprovals(app, deps.approvals, sendError);

  /**
   * Usage metering (TP.4): a check is counted once it has been answered with a verdict (200),
   * for a managed key. Counting runs after the answer is sent: a failure is logged, and never
   * changes or delays a verdict.
   */
  app.addHook("onResponse", async (req, reply) => {
    const store = deps.store;
    const caller = req.caller;
    if (!store || caller?.kind !== "managed" || reply.statusCode !== 200) return;
    if (req.method !== "POST" || req.routeOptions.url !== "/v1/analyze") return;
    const chain = (req.body as { chain?: unknown } | undefined)?.chain;
    if (typeof chain !== "string") return;
    try {
      await store.countCheck(caller.id, chain, new Date(), req.decision ?? undefined);
    } catch (err) {
      // Not ready: the gate has already said so once (ADR-0017); no line per request.
      if (err instanceof StoreNotReadyError) return;
      req.log.error({ err, key: caller.prefix }, "usage not counted");
    }
  });

  /**
   * Data reads (TP.8b): a reputation lookup or a threat feed read answered 200 for a managed
   * key is counted after the answer, apart from checks. Not limited yet (D13).
   */
  const LOOKUPS: Record<string, LookupRoute> = {
    "/v1/reputation": "reputation",
    "/v1/threats": "threats",
    "/v1/threats/stats": "threats_stats",
  };
  app.addHook("onResponse", async (req, reply) => {
    const store = deps.store;
    const caller = req.caller;
    const route = req.method === "GET" ? LOOKUPS[req.routeOptions.url ?? ""] : undefined;
    if (!store || !route || caller?.kind !== "managed" || reply.statusCode !== 200) return;
    try {
      await store.countLookup(caller.id, route);
    } catch (err) {
      if (err instanceof StoreNotReadyError) return;
      req.log.error({ err, key: caller.prefix }, "lookup not counted");
    }
  });

  /**
   * The check log (TP.5): every /v1/analyze call as received and as answered, written after
   * the answer is sent. A failed write is logged and never changes or delays a verdict.
   */
  const answers = new WeakMap<object, unknown>();
  app.addHook("onSend", async (req, _reply, payload) => {
    if (deps.checkLog && req.method === "POST" && req.routeOptions.url === "/v1/analyze") {
      answers.set(req, payload);
    }
    return payload;
  });
  app.addHook("onResponse", async (req, reply) => {
    const store = deps.store;
    if (!store || !deps.checkLog) return;
    if (req.method !== "POST" || req.routeOptions.url !== "/v1/analyze") return;
    const parse = (raw: unknown) => {
      if (typeof raw !== "string") return null;
      try {
        return JSON.parse(raw) as unknown;
      } catch {
        return null;
      }
    };
    const request = req.body ?? null;
    const response = parse(answers.get(req));
    const field = (value: unknown, name: string) => {
      const v = (value as Record<string, unknown> | null)?.[name];
      return typeof v === "string" ? v : null;
    };
    const header = (name: string) => {
      const v = req.headers[name];
      return typeof v === "string" ? v : null;
    };
    const caller = req.caller;
    try {
      await store.logCheck({
        caller: caller?.kind ?? "anonymous",
        keyId: caller?.kind === "managed" ? caller.id : null,
        status: reply.statusCode,
        chain: field(request, "chain"),
        decision: reply.statusCode === 200 ? field(response, "decision") : null,
        durationMs: reply.elapsedTime,
        engineVersion: ENGINE_VERSION,
        requestId: req.id,
        clientIp: clientOf(req, config.proxyTrust),
        userAgent: header("user-agent"),
        origin: header("origin"),
        request,
        response,
      });
    } catch (err) {
      if (err instanceof StoreNotReadyError) return;
      req.log.error({ err }, "check not logged");
    }
  });

  /**
   * What Baret has seen of one address (TP.8) and what its chain says now (TP.8a): a data
   * product, so it needs a key even where the API is open. Codes, counts and facts only;
   * "not seen" is not "safe". Not metered yet (TP.8b).
   */
  app.get<{ Querystring: { chain?: string; address?: string } }>(
    "/v1/reputation",
    async (req, reply) => {
      if (!req.caller) {
        return sendError(reply, 401, "unauthorized", "this route needs an x-api-key");
      }
      const chain = caip2Schema.safeParse(req.query.chain);
      const address = (req.query.address ?? "").trim();
      if (!chain.success || address === "" || address.length > 200) {
        return sendError(
          reply,
          400,
          "invalid_request",
          "`chain` must be a CAIP-2 id and `address` a non-empty address",
        );
      }
      if (!deps.store) {
        return sendError(reply, 503, "store_unavailable", "no store on this deployment");
      }
      // Live chain signals (TP.8a) beside what the log has seen. A chain this API does not
      // serve, or a family without signals: "unsupported". A failure: "unavailable". Neither
      // is ever reported as a clean address.
      const live = engine.chains.some((c) => c.id === chain.data)
        ? engine.signals(chain.data, address).then(
            (r) =>
              r
                ? { status: "ok" as const, ...r }
                : { status: "unsupported" as const, signals: [], facts: {}, sources: [] },
            (err: unknown) => {
              if (err instanceof InvalidRequestError) throw err;
              req.log.warn({ err }, "live signals not read");
              return { status: "unavailable" as const, signals: [], facts: {}, sources: [] };
            },
          )
        : Promise.resolve({ status: "unsupported" as const, signals: [], facts: {}, sources: [] });
      let seen: Awaited<ReturnType<Store["reputationOf"]>>;
      try {
        seen = await deps.store.reputationOf(chain.data, address);
      } catch (err) {
        live.catch(() => {});
        if (!(err instanceof StoreNotReadyError)) req.log.error({ err }, "reputation not read");
        return sendError(reply, 503, "store_unavailable", "reputation could not be read");
      }
      try {
        return { ...seen, live: await live };
      } catch (err) {
        return sendError(reply, 400, "invalid_request", (err as Error).message);
      }
    },
  );

  /**
   * TB.24h-2: the assets the calling key may pay x402 in, from the policy its owner bound.
   * Nothing else of the policy: the key's holder is the agent the policy restrains.
   */
  app.get<{ Querystring: { chain?: string } }>("/v1/key/policy", async (req, reply) => {
    const caller = req.caller;
    if (!deps.store) {
      return sendError(reply, 503, "store_unavailable", "policies are not kept here");
    }
    if (caller?.kind !== "managed") {
      return sendError(reply, 400, "managed_key_required", "a policy is bound to a managed key");
    }
    const chain = caip2Schema.safeParse(req.query.chain);
    if (!chain.success) {
      return sendError(reply, 400, "invalid_request", "`chain` must be a CAIP-2 id");
    }
    const unreadable = () =>
      sendError(reply, 503, "store_unavailable", "the key's policy could not be read");
    let stored: unknown;
    try {
      stored = await deps.store.keyPolicy(caller.id, chain.data);
    } catch (err) {
      if (!(err instanceof StoreNotReadyError)) req.log.error({ err }, "key policy not read");
      return unreadable();
    }
    if (stored === null) return { chain: chain.data, bound: false, allowedAssets: null };
    const policy = guardPolicySchema.safeParse(stored);
    if (!policy.success) {
      req.log.error({ issues: policy.error.issues }, "stored key policy is invalid");
      return unreadable();
    }
    return {
      chain: chain.data,
      bound: true,
      allowedAssets: policy.data.core.x402.allowedAssets,
    };
  });

  /** The caller's own usage, per UTC day and chain (managed keys only). */
  app.get<{ Querystring: { days?: string } }>("/v1/usage", async (req, reply) => {
    const caller = req.caller;
    if (!deps.store) {
      return sendError(reply, 503, "store_unavailable", "usage is not kept on this deployment");
    }
    if (caller?.kind !== "managed") {
      return sendError(reply, 400, "managed_key_required", "usage is kept for managed keys only");
    }
    const days = req.query.days === undefined ? 30 : Number(req.query.days);
    if (!Number.isInteger(days) || days < 1 || days > MAX_USAGE_DAYS) {
      return sendError(reply, 400, "invalid_request", `days must be 1..${MAX_USAGE_DAYS}`);
    }
    try {
      const [rows, used, lookups] = await Promise.all([
        deps.store.usageOf(caller.id, days),
        deps.store.quotaUsage(caller.id),
        deps.store.lookupsOf(caller.id, days),
      ]);
      return {
        key: { prefix: caller.prefix, label: caller.label },
        plan: {
          name: caller.plan,
          monthlyChecks: caller.monthlyChecks,
          perMinute: caller.perMinute,
          usedThisMonth: used,
          resetsAt: nextMonthStart(new Date()).toISOString(),
        },
        days,
        total: rows.reduce((sum, r) => sum + r.checks, 0),
        usage: rows,
        lookups: {
          total: lookups.reduce((sum, r) => sum + r.lookups, 0),
          usage: lookups,
        },
      };
    } catch (err) {
      req.log.error({ err }, "store unavailable during usage read");
      return sendError(reply, 503, "store_unavailable", "usage could not be read");
    }
  });

  registerExplain(app, deps.explainer ?? null, verdictOwner, sendError);

  app.post("/v1/analyze", async (req, reply) => {
    // TB.7: said before anything is counted. A caller that asks for a signature needs one.
    const attest = (req.body as { attest?: unknown } | null)?.attest === true;
    if (attest && !deps.signer) {
      return sendError(reply, 503, "attestation_unavailable", "this deployment signs no verdicts");
    }
    // Plan limit (TP.7): a managed key past its plan's monthly quota gets no verdict. A quota that
    // cannot be read is not assumed free: 503 (fail-closed).
    const caller = req.caller;
    if (deps.store && caller?.kind === "managed" && caller.monthlyChecks !== null) {
      let used: number;
      try {
        used = await deps.store.quotaUsage(caller.id);
      } catch (err) {
        if (!(err instanceof StoreNotReadyError)) req.log.error({ err }, "quota not read");
        return sendError(reply, 503, "store_unavailable", "the plan limit could not be checked");
      }
      if (used >= caller.monthlyChecks) {
        return sendError(reply, 429, "monthly_limit", "the plan's monthly checks are used up", {
          plan: caller.plan,
          limit: caller.monthlyChecks,
          used,
          resetsAt: nextMonthStart(new Date()).toISOString(),
        });
      }
    }
    const body = req.body as { chain?: unknown; request?: unknown; payment?: unknown } | null;
    // TB.3c, ADR-0024: the owner's policy bound to this key on this chain replaces whatever
    // policy or template the request carries. One that cannot be read gives no verdict.
    let input: unknown = req.body;
    let bound = false;
    if (deps.store && caller?.kind === "managed" && typeof body?.chain === "string") {
      let stored: unknown;
      try {
        stored = await deps.store.keyPolicy(caller.id, body.chain);
      } catch (err) {
        if (!(err instanceof StoreNotReadyError)) req.log.error({ err }, "key policy not read");
        return sendError(reply, 503, "store_unavailable", "the key's policy could not be read");
      }
      if (stored !== null) {
        const policy = guardPolicySchema.safeParse(stored);
        if (!policy.success) {
          req.log.error({ issues: policy.error.issues }, "stored key policy is invalid");
          return sendError(reply, 503, "store_unavailable", "the key's policy could not be read");
        }
        const {
          policyTemplate: _t,
          policy: _p,
          policyChanges: _c,
          ...rest
        } = body as Record<string, unknown>;
        input = { ...rest, policy: policy.data };
        bound = true;
      }
    }
    // ADR-0023: a managed key's x402 payments are counted by Baret, not by the caller.
    const payment =
      deps.store && caller?.kind === "managed"
        ? paymentContextSchema.safeParse(body?.payment)
        : null;
    // TB.24g: the owner's yes for exactly these terms, unused. Unreadable: not approved.
    const approvalId = payment?.success ? payment.data.approval : undefined;
    const termsHash =
      payment?.success && approvalId ? approvalTermsHash(approvalTerms(payment.data)) : null;
    let approved = false;
    if (deps.store && caller?.kind === "managed" && approvalId && termsHash) {
      try {
        approved = await deps.store.approvalUsable(caller.id, approvalId, termsHash);
      } catch (err) {
        if (!(err instanceof StoreNotReadyError)) req.log.error({ err }, "approval not read");
      }
    }
    // Whose payments Baret counts (ADR-0023): a managed key's.
    const counted =
      deps.store && caller?.kind === "managed" && payment?.success
        ? { store: deps.store, key: caller, terms: payment.data }
        : null;
    let approvalUsed = false;
    const judge = async () => {
      let ledger: PaymentLedger | undefined;
      let view: LedgerView | undefined;
      if (counted) {
        const { network, payTo } = counted.terms.requirements;
        try {
          view = await counted.store.ledgerView(counted.key.id, {
            chain: network,
            payTo,
            origin: new URL(counted.terms.origin).origin,
          });
          ledger = {
            status: "ok",
            spendHistory: view.spent,
            paidBefore: view.paidBefore,
            originPayees: view.originPayees,
          };
        } catch (err) {
          if (!(err instanceof StoreNotReadyError)) req.log.error({ err }, "x402 ledger not read");
          ledger = { status: "unavailable" };
        }
      }
      const verdict = await engine.analyze(input, {
        requestId: req.id,
        ...(ledger ? { ledger } : {}),
        ...(approved ? { approved } : {}),
      });
      if (approved && approvalId && termsHash && counted) {
        // Used once per request, however often the ledger makes Baret judge it again.
        if (verdict.decision !== "blocked" && !approvalUsed) {
          try {
            approvalUsed = await counted.store.consumeApproval(
              counted.key.id,
              approvalId,
              termsHash,
            );
          } catch (err) {
            if (!(err instanceof StoreNotReadyError)) req.log.error({ err }, "approval not used");
            return sendError(reply, 503, "store_unavailable", "the approval could not be used");
          }
          // Another request used it first: one approval, one payment.
          if (!approvalUsed)
            return sendError(reply, 409, "approval_used", "this approval was used");
        }
        verdict.sources.push({ name: "owner-approval", status: "ok" });
      }
      if (counted && verdict.decision !== "blocked") {
        const r = counted.terms.requirements;
        const at = new Date();
        let outcome: RecordOutcome;
        try {
          outcome = await counted.store.recordPayment(
            {
              keyId: counted.key.id,
              chain: r.network,
              asset: r.asset,
              payTo: r.payTo,
              amount: r.amount,
              origin: new URL(counted.terms.origin).origin,
              paymentHash: createHash("sha256")
                .update(JSON.stringify([body?.chain ?? null, body?.request ?? null]))
                .digest("hex"),
              requestId: req.id,
              decision: verdict.decision,
              at,
            },
            view?.version,
          );
        } catch (err) {
          // An allowed payment Baret cannot count is not allowed (fail-closed).
          if (!(err instanceof StoreNotReadyError))
            req.log.error({ err }, "x402 payment not recorded");
          return sendError(reply, 503, "store_unavailable", "the payment could not be recorded");
        }
        if (outcome === "stale") return null;
        if (outcome === "recorded" && view && deps.capAlerts) {
          // After the verdict is decided, beside the answer: an alert never delays or changes it.
          void sendCapAlert(deps.capAlerts, {
            key: counted.key,
            policy: (input as { policy?: unknown }).policy,
            payment: r,
            spent: view.spent,
            at,
            log: req.log,
          });
        }
      }
      if (bound) verdict.sources.push({ name: "key-policy", status: "ok" });
      // Last, so nothing in the verdict changes after it is signed.
      const chain = engine.chains.find((c) => c.id === verdict.chain);
      if (attest && deps.signer && chain && verdict.decision !== "blocked") {
        const policy = appliedPolicy(analyzeRequestSchema.parse(input), chain);
        verdict.attestation = deps.signer.attest(req.body, policy, verdict);
      }
      req.decision = verdict.decision;
      deps.explainer?.remember(req.id, verdictOwner(req), verdict);
      return verdict;
    };
    try {
      // TB.3d: another payment of this key was counted while this one was judged, so its caps
      // were read too low. Judge it again; from the second try one at a time per key, so a
      // burst of payments drains instead of racing.
      let answer = await judge();
      if (answer === null && counted) {
        answer = await keyTurns.run(counted.key.id, async () => {
          for (let i = 0; i < LEDGER_RETRIES; i++) {
            const again = await judge();
            if (again !== null) return again;
          }
          return null;
        });
      }
      return (
        answer ??
        sendError(reply, 503, "ledger_busy", "other payments of this key are being checked")
      );
    } catch (err) {
      if (err instanceof InvalidRequestError) {
        return sendError(reply, 400, "invalid_request", err.message);
      }
      if (err instanceof ChainUnsupportedError) {
        return sendError(reply, 400, "chain_unsupported", err.message);
      }
      if (err instanceof ChainUnavailableError) {
        // Fail closed: no verdict. Clients show "Can't reach Baret" (Blocked).
        const { chain } = req.body as { chain?: unknown };
        req.log.warn({ err, chain }, "chain unavailable");
        return sendError(reply, 503, "rpc_unavailable", "the chain could not be read");
      }
      throw err;
    }
  });

  return app;
}
