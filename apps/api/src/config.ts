import { chainEnvName, enabledChains } from "@baret/chains";
import type { ChainConfig } from "@baret/core";
import { z } from "zod";
import { parseSeed } from "./attest.js";
import type { LlmConfig } from "./explain.js";
import { FEED_SOURCES } from "./reported-feed.js";

/**
 * Every variable the API reads, validated at start-up: a bad value stops the boot instead
 * of serving with a guessed default. The list and its meaning: docs/operations/environments.md.
 * Chains are enabled by their CHAIN_<SLUG>_RPC_URL (packages/chains `enabledChains`).
 */

const list = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s !== ""),
  );
const optionalInt = (min: number) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === "" ? null : Number(v)))
    .pipe(z.number().int().min(min).nullable());
const int = (fallback: number, min = 1) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === "" ? fallback : Number(v)))
    .pipe(z.number().int().min(min));

const envSchema = z.object({
  PORT: int(8080),
  HOST: z.string().default("0.0.0.0"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  BARET_ENV: z.enum(["local", "staging", "production"]).default("local"),
  BARET_API_KEYS: list,
  BARET_CORS_ORIGINS: list,
  /** Baret's own sites: their calls are demos and never enter the threat feed (TP.12). */
  BARET_OWN_ORIGINS: list.default(["https://usebaret.com", "https://app.usebaret.com"]),
  BARET_RATE_LIMIT_PER_MINUTE: int(120),
  BARET_REQUEST_TIMEOUT_MS: int(8000),
  BARET_VERDICT_TTL_SECONDS: int(30),
  /** The Ed25519 seed that signs verdicts (TB.7): 32 bytes, base64 or hex. Empty: none signed. */
  BARET_ATTESTATION_KEY: z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (!v || v.trim() === "") return null;
      const seed = parseSeed(v.trim());
      if (!seed) ctx.addIssue({ code: "custom", message: "must be 32 bytes, base64 or hex" });
      return seed;
    }),
  /** Public lists the API fetches into its store (TB.19, ADR-0025), e.g. `scamsniffer`. */
  BARET_REPORTED_FEEDS: list,
  /** X-Forwarded-For entries the host's proxy adds on a direct request (Render: 1). */
  BARET_PROXY_DIRECT_HOPS: optionalInt(0),
  /** Entries on a request through a site's rewrite (Vercel → Render). */
  BARET_PROXY_EDGE_HOPS: optionalInt(0),
  /** Shared secret the sites' edge sends in x-baret-edge. */
  BARET_EDGE_SECRET: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== "" ? v : null)),
  /**
   * NEAR Agent Market (TN.13): the agent's token (`aat_…`) and the webhook signing secret
   * (`whsec_…`, the agent's Edit page). Both set: POST /v1/market/webhook answers hires.
   */
  NEAR_MARKET_TOKEN: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== "" ? v.trim() : null)),
  NEAR_MARKET_WEBHOOK_SECRET: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== "" ? v.trim() : null))
    .pipe(z.string().min(32, "must be the market's signing secret (32+ characters)").nullable()),
  NEAR_MARKET_API: z.string().url().default("https://market.near.ai"),
  /**
   * Sign-in (ADR-0018, ADR-0019): each provider's OAuth client id and secret, both or neither,
   * and the site's public URL, where the callbacks and every redirect go.
   */
  GITHUB_CLIENT_ID: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== "" ? v.trim() : null)),
  GITHUB_CLIENT_SECRET: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== "" ? v.trim() : null)),
  GOOGLE_CLIENT_ID: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== "" ? v.trim() : null)),
  GOOGLE_CLIENT_SECRET: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== "" ? v.trim() : null)),
  BARET_PUBLIC_URL: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== "" ? v.trim().replace(/\/+$/, "") : null))
    .pipe(z.string().url().nullable()),
  /**
   * E-mail to owners (TB.24g-2): the ZeptoMail send key ("Send Mail Token"; with or without
   * its `Zoho-enczapikey` word). Empty: no e-mail, and owner approvals answer 503.
   */
  BARET_ZEPTOMAIL_TOKEN: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== "" ? v.trim() : null)),
  /** The send endpoint: the account's region (EU by default). */
  BARET_ZEPTOMAIL_URL: z.string().url().default("https://api.zeptomail.eu/v1.1/email"),
  /** The sender, an address on a domain verified in ZeptoMail. */
  BARET_MAIL_FROM: z.email().default("approvals@usebaret.com"),
  /** Error tracking (ADR-0033): the Sentry project's DSN. Empty: errors stay in the log. */
  SENTRY_DSN: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== "" ? v.trim() : null))
    .pipe(
      z
        .string()
        .regex(
          /^https:\/\/\w+@[\w.-]+\/\d+$/,
          "must be a Sentry DSN (https://<key>@<host>/<project>)",
        )
        .nullable(),
    ),
  /**
   * The language model behind /v1/explain (ADR-0034): any OpenAI-compatible endpoint. All three
   * or none; without them the route answers 503.
   */
  LLM_BASE_URL: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== "" ? v.trim().replace(/\/+$/, "") : null))
    .pipe(z.url({ protocol: /^https$/, error: "must be an https:// URL" }).nullable()),
  LLM_API_KEY: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== "" ? v.trim() : null)),
  LLM_MODEL: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== "" ? v.trim() : null)),
  /** Model calls a UTC day; the default stays inside the free allowance of ADR-0034. */
  BARET_LLM_DAILY_LIMIT: int(200),
  /**
   * Paid plans (TP.10): the Paddle API key and the webhook destination's secret, both or
   * neither. A key says itself whether it is a sandbox or a live one.
   */
  PADDLE_API_KEY: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== "" ? v.trim() : null))
    .pipe(
      z
        .string()
        .regex(/^pdl_(live|sdbx)_apikey_/, "must be a Paddle API key (pdl_…_apikey_…)")
        .nullable(),
    ),
  /** Sandbox only: the sign-in identities that may buy with a test card (ADR-0041). */
  PADDLE_TESTERS: list.pipe(
    z.array(z.string().regex(/^(github|google):\d+$/, "must be github:<id> or google:<id>")),
  ),
  PADDLE_WEBHOOK_SECRET: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== "" ? v.trim() : null))
    .pipe(
      z
        .string()
        .regex(/^pdl_ntfset_/, "must be the destination's secret key (pdl_ntfset_…)")
        .nullable(),
    ),
  /** The store (ADR-0016): a postgres:// URL. Empty: no store, the API keeps no state. */
  DATABASE_URL: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== "" ? v.trim() : null))
    .pipe(
      z
        .string()
        .regex(/^postgres(ql)?:\/\//, "must be a postgres:// or postgresql:// URL")
        .nullable(),
    ),
});

export interface ChainEndpoints {
  chain: ChainConfig;
  rpcUrl: string;
  /** The node for debug_traceCall; the main RPC when unset. */
  traceRpcUrl: string;
}

export interface ApiConfig {
  port: number;
  host: string;
  logLevel: z.infer<typeof envSchema>["LOG_LEVEL"];
  env: z.infer<typeof envSchema>["BARET_ENV"];
  apiKeys: string[];
  corsOrigins: string[];
  ownOrigins: string[];
  rateLimitPerMinute: number;
  requestTimeoutMs: number;
  verdictTtlSeconds: number;
  /** The seed of the key that signs verdicts (TB.7); null: verdicts are not signed. */
  attestationSeed: Buffer | null;
  proxyTrust: { directHops: number | null; edgeHops: number | null; edgeSecret: string | null };
  chains: ChainEndpoints[];
  /** Agent Market webhook settings; null when the webhook is off. */
  market: { token: string; webhookSecret: string; apiUrl: string } | null;
  /** Postgres URL (ADR-0016); null: no store. */
  databaseUrl: string | null;
  /** Fetched reported lists (ADR-0025), by id in FEED_SOURCES. Needs the store. */
  reportedFeeds: string[];
  /** Sign-in (ADR-0018, ADR-0019): the site's URL and each configured provider's client. */
  signIn: {
    publicUrl: string | null;
    github: OAuthClient | null;
    google: OAuthClient | null;
  };
  /** Sentry DSN (ADR-0033); null: errors are only logged. */
  sentryDsn: string | null;
  /** E-mail to owners (TB.24g-2); null: none configured. */
  mail: { token: string; url: string; from: string } | null;
  /** Paddle (TP.10); null: no plan can be bought on this deployment. */
  paddle: PaddleConfig | null;
  /** The model behind /v1/explain (ADR-0034); null: none. */
  llm: LlmConfig | null;
}

export interface PaddleConfig {
  apiKey: string;
  webhookSecret: string;
  environment: "sandbox" | "live";
  /** The identities that may buy; null: everyone. Never null for a sandbox in production. */
  testers: string[] | null;
}

export interface OAuthClient {
  clientId: string;
  clientSecret: string;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): ApiConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new Error(`invalid environment:\n  ${issues.join("\n  ")}`);
  }
  const e = parsed.data;
  if (e.BARET_ENV === "production" && e.BARET_API_KEYS.length === 0) {
    throw new Error("BARET_API_KEYS must be set in production");
  }
  // Half a market setup is a mistake, not a choice: a secret with no token cannot deliver,
  // a token with no secret cannot tell the market's calls from anyone's.
  if ((e.NEAR_MARKET_TOKEN === null) !== (e.NEAR_MARKET_WEBHOOK_SECRET === null)) {
    throw new Error(
      "NEAR_MARKET_TOKEN and NEAR_MARKET_WEBHOOK_SECRET are set together or not at all",
    );
  }
  if ((e.PADDLE_API_KEY === null) !== (e.PADDLE_WEBHOOK_SECRET === null)) {
    throw new Error("PADDLE_API_KEY and PADDLE_WEBHOOK_SECRET are set together or not at all");
  }
  const paddleEnv = e.PADDLE_API_KEY?.startsWith("pdl_live_") ? "live" : "sandbox";
  // A test deployment must never charge a real card. In the sandbox anyone pays with a
  // published test card, so in production it is open only to named testers.
  if (e.PADDLE_API_KEY && paddleEnv === "live" && e.BARET_ENV !== "production") {
    throw new Error("PADDLE_API_KEY: only production takes a live key");
  }
  const testers = e.PADDLE_TESTERS.length > 0 ? e.PADDLE_TESTERS : null;
  if (e.PADDLE_API_KEY && paddleEnv === "sandbox" && e.BARET_ENV === "production" && !testers) {
    throw new Error("PADDLE_API_KEY: a sandbox key in production needs PADDLE_TESTERS");
  }
  if (e.PADDLE_API_KEY && paddleEnv === "live" && testers) {
    throw new Error("PADDLE_TESTERS is for a sandbox key; a live key sells to everyone");
  }
  if (e.PADDLE_API_KEY && !e.DATABASE_URL) {
    throw new Error("PADDLE_API_KEY needs DATABASE_URL (subscriptions are kept in the store)");
  }
  const llm = [e.LLM_BASE_URL, e.LLM_API_KEY, e.LLM_MODEL];
  if (llm.some((v) => v !== null) && llm.some((v) => v === null)) {
    throw new Error("LLM_BASE_URL, LLM_API_KEY and LLM_MODEL are set together or not at all");
  }
  for (const p of ["GITHUB", "GOOGLE"] as const) {
    if ((e[`${p}_CLIENT_ID`] === null) !== (e[`${p}_CLIENT_SECRET`] === null)) {
      throw new Error(`${p}_CLIENT_ID and ${p}_CLIENT_SECRET are set together or not at all`);
    }
    if (e[`${p}_CLIENT_ID`] && !e.BARET_PUBLIC_URL) {
      throw new Error(`BARET_PUBLIC_URL must be set for ${p} sign-in (the callback goes there)`);
    }
  }
  for (const f of e.BARET_REPORTED_FEEDS) {
    if (!Object.hasOwn(FEED_SOURCES, f))
      throw new Error(
        `BARET_REPORTED_FEEDS: unknown list ${f} (known: ${Object.keys(FEED_SOURCES).join(", ")})`,
      );
  }
  // A fetched list lives in the store; without one it could never load, and every verdict
  // on its family would fail closed.
  if (e.BARET_REPORTED_FEEDS.length > 0 && !e.DATABASE_URL) {
    throw new Error("BARET_REPORTED_FEEDS needs DATABASE_URL (the lists are kept in the store)");
  }
  const client = (id: string | null, secret: string | null): OAuthClient | null =>
    id && secret ? { clientId: id, clientSecret: secret } : null;
  return {
    port: e.PORT,
    host: e.HOST,
    logLevel: e.LOG_LEVEL,
    env: e.BARET_ENV,
    apiKeys: e.BARET_API_KEYS,
    corsOrigins: e.BARET_CORS_ORIGINS,
    ownOrigins: e.BARET_OWN_ORIGINS,
    rateLimitPerMinute: e.BARET_RATE_LIMIT_PER_MINUTE,
    requestTimeoutMs: e.BARET_REQUEST_TIMEOUT_MS,
    verdictTtlSeconds: e.BARET_VERDICT_TTL_SECONDS,
    attestationSeed: e.BARET_ATTESTATION_KEY,
    proxyTrust: {
      directHops: e.BARET_PROXY_DIRECT_HOPS,
      edgeHops: e.BARET_PROXY_EDGE_HOPS,
      edgeSecret: e.BARET_EDGE_SECRET,
    },
    chains: enabledChains(env).map((chain) => {
      const rpcUrl = (env[chainEnvName(chain, "RPC_URL")] ?? "").trim();
      const trace = (env[chainEnvName(chain, "TRACE_RPC_URL")] ?? "").trim();
      return { chain, rpcUrl, traceRpcUrl: trace === "" ? rpcUrl : trace };
    }),
    market:
      e.NEAR_MARKET_TOKEN && e.NEAR_MARKET_WEBHOOK_SECRET
        ? {
            token: e.NEAR_MARKET_TOKEN,
            webhookSecret: e.NEAR_MARKET_WEBHOOK_SECRET,
            apiUrl: e.NEAR_MARKET_API,
          }
        : null,
    databaseUrl: e.DATABASE_URL,
    sentryDsn: e.SENTRY_DSN,
    reportedFeeds: e.BARET_REPORTED_FEEDS,
    signIn: {
      publicUrl: e.BARET_PUBLIC_URL,
      github: client(e.GITHUB_CLIENT_ID, e.GITHUB_CLIENT_SECRET),
      google: client(e.GOOGLE_CLIENT_ID, e.GOOGLE_CLIENT_SECRET),
    },
    mail: e.BARET_ZEPTOMAIL_TOKEN
      ? { token: e.BARET_ZEPTOMAIL_TOKEN, url: e.BARET_ZEPTOMAIL_URL, from: e.BARET_MAIL_FROM }
      : null,
    paddle:
      e.PADDLE_API_KEY && e.PADDLE_WEBHOOK_SECRET
        ? {
            apiKey: e.PADDLE_API_KEY,
            webhookSecret: e.PADDLE_WEBHOOK_SECRET,
            environment: paddleEnv,
            testers,
          }
        : null,
    llm:
      e.LLM_BASE_URL && e.LLM_API_KEY && e.LLM_MODEL
        ? {
            baseUrl: e.LLM_BASE_URL,
            apiKey: e.LLM_API_KEY,
            model: e.LLM_MODEL,
            dailyLimit: e.BARET_LLM_DAILY_LIMIT,
          }
        : null,
  };
}
