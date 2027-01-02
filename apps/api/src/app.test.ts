import { getChain } from "@baret/chains";
import {
  type AdapterInput,
  type AdapterResult,
  type ChainConfig,
  ChainUnavailableError,
  type EngineAdapter,
  InvalidRequestError,
} from "@baret/core";
import { createEngine } from "@baret/engine";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { type ApiDeps, buildApp } from "./app.js";
import { clientOf } from "./client.js";
import { loadConfig } from "./config.js";

const MONAD = getChain("eip155:10143") as ChainConfig;
const USER = "0x00000000000000000000000000000000000000a1";

/** An adapter that answers whatever the test sets, so the HTTP layer is tested alone. */
function fakeAdapter(answer: (input: AdapterInput) => Promise<AdapterResult>): EngineAdapter {
  return {
    family: "evm",
    version: "test",
    requestSchema: z.object({ kind: z.literal("call") }).passthrough(),
    analyze: answer,
    health: async () => ({ reachable: true, rightChain: true, simulation: "trace" }),
  };
}
const clean: AdapterResult = {
  drafts: [],
  estimatedChanges: [],
  allowances: [],
  sources: [{ name: "rpc", status: "ok" }],
  pinnedAt: { kind: "block", value: "1" },
  simulation: "trace",
  confidence: "high",
};

let app: FastifyInstance | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});

async function start(
  answer: (input: AdapterInput) => Promise<AdapterResult> = async () => clean,
  apiKeys: string[] = [],
  store: ApiDeps["store"] = null,
  rateLimitPerMinute = 1000,
  edgeSecret: string | null = null,
) {
  app = await buildApp({
    store,
    config: {
      logLevel: "silent",
      apiKeys,
      corsOrigins: [],
      rateLimitPerMinute,
      proxyTrust: { directHops: edgeSecret ? 1 : null, edgeHops: null, edgeSecret },
    },
    engine: createEngine({
      adapters: { evm: fakeAdapter(answer) },
      chains: [MONAD],
      verdictTtlSeconds: 30,
      now: () => 1_800_000_000,
    }),
    health: async () => ({ reachable: true, rightChain: true, simulation: "trace" }),
  });
  return app;
}

const unused = async () => {
  throw new Error("not in this test");
};
const noKeys = {
  ping: async () => true,
  findApiKey: async () => null,
  countCheck: unused,
  usageOf: unused,
  countLookup: unused,
  lookupsOf: unused,
  logCheck: unused,
  quotaUsage: unused,
  reputationOf: unused,
  ledgerView: unused,
  recordPayment: unused,
  keyPolicy: async () => null,
  approvalUsable: unused,
  consumeApproval: unused,
};
const MANAGED = `bk_${"m".repeat(43)}`;
const keyStore = {
  ...noKeys,
  findApiKey: async (key: string) =>
    key === MANAGED
      ? {
          id: "0b6b9a4e-0000-4000-8000-000000000001",
          prefix: "bk_mmmmmmm",
          label: "pilot",
          plan: "unlimited",
          accountId: null,
          monthlyChecks: null,
          perMinute: null,
          threatFeed: false,
        }
      : null,
};

const body = {
  chain: "eip155:10143",
  request: { kind: "call", tx: { from: USER } },
  policyTemplate: "balanced",
};

describe("POST /v1/analyze", () => {
  it("answers a verdict", async () => {
    const res = await (await start()).inject({ method: "POST", url: "/v1/analyze", payload: body });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ decision: "safe", chain: "eip155:10143" });
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("is 400 for a body off the schema, an unserved chain, and a bad request", async () => {
    const a = await start(async () => {
      throw new InvalidRequestError("the sender cannot be the zero address");
    });
    const off = await a.inject({ method: "POST", url: "/v1/analyze", payload: { chain: "x" } });
    expect(off.statusCode).toBe(400);
    expect(off.json().error.code).toBe("invalid_request");
    const chain = await a.inject({
      method: "POST",
      url: "/v1/analyze",
      payload: { ...body, chain: "eip155:8453" },
    });
    expect(chain.json().error.code).toBe("chain_unsupported");
    const bad = await a.inject({ method: "POST", url: "/v1/analyze", payload: body });
    expect(bad.json()).toEqual({
      error: { code: "invalid_request", message: "the sender cannot be the zero address" },
    });
  });

  it("is 503 and never a verdict when the chain cannot be read", async () => {
    const a = await start(async () => {
      throw new ChainUnavailableError("node down");
    });
    const res = await a.inject({ method: "POST", url: "/v1/analyze", payload: body });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("rpc_unavailable");
  });

  it("hides an unexpected error's message", async () => {
    const a = await start(async () => {
      throw new Error("secret internal detail");
    });
    const res = await a.inject({ method: "POST", url: "/v1/analyze", payload: body });
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain("secret");
  });

  it("asks for a key when keys are configured, but not on /health", async () => {
    const a = await start(undefined, ["k1"]);
    expect((await a.inject({ method: "POST", url: "/v1/analyze", payload: body })).statusCode).toBe(
      401,
    );
    const ok = await a.inject({
      method: "POST",
      url: "/v1/analyze",
      payload: body,
      headers: { "x-api-key": "k1" },
    });
    expect(ok.statusCode).toBe(200);
    expect((await a.inject({ url: "/health" })).statusCode).toBe(200);
  });

  const analyze = (a: FastifyInstance, key?: string) =>
    a.inject({
      method: "POST",
      url: "/v1/analyze",
      payload: body,
      headers: key === undefined ? {} : { "x-api-key": key },
    });

  it("lets the site's live check through without a key, on a small budget per visitor", async () => {
    const a = await start(undefined, ["k1"], null, 1000, "edge");
    const check = (headers: Record<string, string>, url = "/v1/analyze") =>
      a.inject({ method: "POST", url, payload: body, headers });
    const visitor = { "x-baret-edge": "edge", "x-baret-client": "203.0.113.7" };
    expect((await check({ "x-baret-edge": "guess" })).statusCode).toBe(401);
    // A key that is sent is still checked, and nothing else opens.
    expect((await check({ ...visitor, "x-api-key": "nope" })).statusCode).toBe(401);
    expect((await a.inject({ url: "/v1/chains", headers: visitor })).statusCode).toBe(401);
    const codes: number[] = [];
    for (let i = 0; i < 21; i++) codes.push((await check(visitor)).statusCode);
    expect(codes).toEqual([...Array(20).fill(200), 429]);
    expect((await check({ ...visitor, "x-baret-client": "203.0.113.8" })).statusCode).toBe(200);
  });

  it("takes a managed key from the store, beside the owner keys (TP.3)", async () => {
    const a = await start(undefined, ["k1"], keyStore);
    expect((await analyze(a, MANAGED)).statusCode).toBe(200);
    expect((await analyze(a, "k1")).statusCode).toBe(200);
    expect((await analyze(a, `bk_${"x".repeat(43)}`)).statusCode).toBe(401);
    expect((await analyze(a)).statusCode).toBe(401);
  });

  it("checks a key that is sent even when keys are not required", async () => {
    const a = await start(undefined, [], keyStore);
    expect((await analyze(a)).statusCode).toBe(200);
    expect((await analyze(a, MANAGED)).statusCode).toBe(200);
    const wrong = await analyze(a, "not-a-key");
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json().error.code).toBe("unauthorized");
  });

  it("refuses an unknown key when there is no store", async () => {
    expect((await analyze(await start(), MANAGED)).statusCode).toBe(401);
  });

  it("answers 503, never lets the request through, when the store cannot be read", async () => {
    const down = {
      ...noKeys,
      ping: async () => false,
      findApiKey: async () => {
        throw new Error("connection refused");
      },
    };
    const a = await start(undefined, [], down);
    const res = await analyze(a, MANAGED);
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("store_unavailable");
    expect(res.body).not.toContain("refused");
    // An owner key does not need the store.
    await a.close();
    expect((await analyze(await start(undefined, ["k1"], down), "k1")).statusCode).toBe(200);
  });
});

describe("request id", () => {
  it("is one UUID in the header and the verdict", async () => {
    const api = await start();
    const res = await api.inject({ method: "POST", url: "/v1/analyze", payload: body });
    expect(res.statusCode).toBe(200);
    expect(res.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.json().meta.requestId).toBe(res.headers["x-request-id"]);
  });
});

describe("rate limit", () => {
  it("answers 429 (the status, not only the body) past the per-IP limit", async () => {
    const api = await start(undefined, [], null, 2);
    expect((await api.inject({ url: "/v1/chains" })).statusCode).toBe(200);
    const ok = await api.inject({ url: "/v1/chains" });
    expect(ok.headers["x-ratelimit-remaining"]).toBe("0");
    expect(ok.headers["x-request-id"]).toBeTruthy();
    const over = await api.inject({ url: "/v1/chains" });
    expect(over.statusCode).toBe(429);
    expect(over.json()).toEqual({
      error: {
        code: "rate_limited",
        message: "more than 2 requests a minute",
        details: { scope: "ip", limit: 2 },
      },
    });
  });
});

describe("GET /health", () => {
  it("counts the X-Forwarded-For entries, and only counts them", async () => {
    const res = await (await start()).inject({
      url: "/health",
      headers: { "x-forwarded-for": "1.2.3.4, 10.0.0.1" },
    });
    expect(res.json()).toMatchObject({ status: "ok", forwardedHops: 2 });
    expect(res.body).not.toContain("1.2.3.4");
  });
});

describe("clientOf behind Render (3 proxy entries, measured)", () => {
  const trust = { directHops: 3, edgeHops: null, edgeSecret: null };
  const req = (xff: string) =>
    ({ headers: { "x-forwarded-for": xff }, ip: "x", socket: { remoteAddress: "peer" } }) as never;

  it("takes the entry three places from the right", () => {
    expect(clientOf(req("203.0.113.9, 10.0.0.1, 10.0.0.2"), trust)).toBe("203.0.113.9");
  });

  it("ignores what a caller forges on the left", () => {
    expect(clientOf(req("6.6.6.6, 203.0.113.9, 10.0.0.1, 10.0.0.2"), trust)).toBe("203.0.113.9");
    expect(clientOf(req("7.7.7.7, 6.6.6.6, 203.0.113.9, 10.0.0.1, 10.0.0.2"), trust)).toBe(
      "203.0.113.9",
    );
  });
});

describe("chains and templates", () => {
  it("lists the served chains with their features", async () => {
    const res = await (await start()).inject({ url: "/v1/chains" });
    expect(res.json().chains).toEqual([
      expect.objectContaining({ chain: "eip155:10143", family: "evm", network: "testnet" }),
    ]);
  });

  it("fills the templates for a served chain", async () => {
    const a = await start();
    const res = await a.inject({ url: "/v1/policy/templates?chain=eip155:10143" });
    expect(Object.keys(res.json().templates)).toEqual(["strict", "balanced", "permissive"]);
    expect(res.json().templates.balanced.core.x402.allowedAssets).toEqual([MONAD.usdc?.id]);
    expect((await a.inject({ url: "/v1/policy/templates?chain=eip155:1" })).statusCode).toBe(400);
  });

  it("is ready when every served chain answers", async () => {
    const res = await (await start()).inject({ url: "/health/ready" });
    expect(res.statusCode).toBe(200);
    expect(res.json().chains[0]).toMatchObject({ chain: "eip155:10143", reachable: true });
    expect(res.json().store).toBe("off");
  });

  it("needs the store to answer when there is one (ADR-0016)", async () => {
    const up = await (await start(undefined, [], { ...noKeys, ping: async () => true })).inject({
      url: "/health/ready",
    });
    expect(up.statusCode).toBe(200);
    expect(up.json().store).toBe("ok");
    await app?.close();
    const down = await (await start(undefined, [], { ...noKeys, ping: async () => false })).inject({
      url: "/health/ready",
    });
    expect(down.statusCode).toBe(503);
    expect(down.json()).toMatchObject({ status: "not_ready", store: "unreachable" });
  });
});

describe("loadConfig", () => {
  it("enables a chain only with its RPC URL and defaults the trace node to it", () => {
    const c = loadConfig({ CHAIN_MONAD_TESTNET_RPC_URL: "https://rpc.example" });
    expect(c.chains).toEqual([
      { chain: MONAD, rpcUrl: "https://rpc.example", traceRpcUrl: "https://rpc.example" },
    ]);
    expect(loadConfig({}).chains).toEqual([]);
  });

  it("refuses a bad value and production without API keys", () => {
    expect(() => loadConfig({ PORT: "abc" })).toThrow(/PORT/);
    expect(() => loadConfig({ BARET_ENV: "production" })).toThrow(/BARET_API_KEYS/);
    expect(loadConfig({ BARET_API_KEYS: "a, b" }).apiKeys).toEqual(["a", "b"]);
  });

  it("turns each sign-in provider on only with its id, secret and the site's URL", () => {
    expect(loadConfig({}).signIn).toEqual({ publicUrl: null, github: null, google: null });
    const env = {
      GITHUB_CLIENT_ID: "gh",
      GITHUB_CLIENT_SECRET: "gh-secret",
      GOOGLE_CLIENT_ID: "go",
      GOOGLE_CLIENT_SECRET: "go-secret",
      BARET_PUBLIC_URL: "https://usebaret.com/",
    };
    expect(loadConfig(env).signIn).toEqual({
      publicUrl: "https://usebaret.com",
      github: { clientId: "gh", clientSecret: "gh-secret" },
      google: { clientId: "go", clientSecret: "go-secret" },
    });
    expect(() => loadConfig({ GOOGLE_CLIENT_ID: "go" })).toThrow(/together/);
    expect(() => loadConfig({ GITHUB_CLIENT_ID: "id", GITHUB_CLIENT_SECRET: "s" })).toThrow(
      /BARET_PUBLIC_URL/,
    );
  });

  it("takes a postgres URL for the store and refuses anything else", () => {
    expect(loadConfig({}).databaseUrl).toBeNull();
    expect(loadConfig({ DATABASE_URL: " " }).databaseUrl).toBeNull();
    const url = "postgresql://baret:pw@db.internal:5432/baret";
    expect(loadConfig({ DATABASE_URL: url }).databaseUrl).toBe(url);
    expect(() => loadConfig({ DATABASE_URL: "mysql://x" })).toThrow(/DATABASE_URL/);
  });

  it("turns on known fetched lists only, and only with a store (ADR-0025)", () => {
    const db = "postgresql://baret:pw@db.internal:5432/baret";
    expect(loadConfig({}).reportedFeeds).toEqual([]);
    expect(
      loadConfig({ BARET_REPORTED_FEEDS: "scamsniffer", DATABASE_URL: db }).reportedFeeds,
    ).toEqual(["scamsniffer"]);
    expect(() => loadConfig({ BARET_REPORTED_FEEDS: "scamsniffer" })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ BARET_REPORTED_FEEDS: "nope", DATABASE_URL: db })).toThrow(
      /unknown list nope/,
    );
  });
});

describe("x402 ledger of a managed key (ADR-0023)", () => {
  const PAYEE = "0x00000000000000000000000000000000000000B2";
  const USDC = "eip155:10143/erc20:0x534b2f3A21130d7a60830c2Df862319e593943A3";
  const paying = (extra: Record<string, unknown> = {}) => ({
    chain: "eip155:10143",
    request: { kind: "call", tx: { from: USER, to: USER, data: "0x", value: "0" } },
    payment: {
      origin: "https://shop.example/x",
      requirements: {
        scheme: "exact",
        network: "eip155:10143",
        payTo: PAYEE,
        asset: USDC,
        amount: "10000",
      },
      // What a compromised agent sends: nothing spent.
      spendHistory: [],
    },
    ...extra,
  });
  type Entry = Parameters<NonNullable<ApiDeps["store"]>["recordPayment"]>[0];

  function ledgerStore(over: Partial<NonNullable<ApiDeps["store"]>> = {}) {
    const rows: Entry[] = [];
    const store = {
      ...keyStore,
      countCheck: async () => {},
      ledgerView: async (_k: string, p: { chain: string; payTo: string; origin: string }) => ({
        spent: rows.map((r) => ({ asset: r.asset, amount: r.amount, timestamp: 1_799_999_000 })),
        paidBefore: rows.some(
          (r) => r.chain === p.chain && r.payTo.toLowerCase() === p.payTo.toLowerCase(),
        ),
        originPayees: [
          ...new Set(
            rows
              .filter((r) => r.chain === p.chain && r.origin === p.origin)
              .map((r) => r.payTo.toLowerCase()),
          ),
        ],
        version: String(rows.length),
      }),
      recordPayment: async (e: Entry, seen?: string) => {
        if (rows.some((r) => r.paymentHash === e.paymentHash)) return "known" as const;
        if (seen !== undefined && seen !== String(rows.length)) return "stale" as const;
        rows.push(e);
        return "recorded" as const;
      },
      ...over,
    };
    return { store, rows };
  }
  const post = (a: FastifyInstance, body: object, key = MANAGED) =>
    a.inject({ method: "POST", url: "/v1/analyze", payload: body, headers: { "x-api-key": key } });

  it("judges with Baret's history, warns on a first payee, and records an allowed payment once", async () => {
    const seen: unknown[] = [];
    const { store, rows } = ledgerStore();
    const a = await start(
      async (input) => {
        seen.push((input as { payment: { spendHistory?: unknown } }).payment.spendHistory);
        return clean;
      },
      [],
      store,
    );
    const first = await post(a, paying());
    expect(first.statusCode).toBe(200);
    expect(first.json().decision).toBe("caution");
    expect(first.json().findings.map((f: { code: string }) => f.code)).toEqual(["X402_NEW_PAYEE"]);
    expect(first.json().sources).toContainEqual({ name: "payment-ledger", status: "ok" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      payTo: PAYEE,
      amount: "10000",
      origin: "https://shop.example",
      decision: "caution",
    });

    const again = await post(a, paying());
    expect(again.json().decision).toBe("safe");
    expect(rows).toHaveLength(1); // the same request is one payment
    expect(seen[1]).toEqual([{ asset: USDC, amount: "10000", timestamp: 1_799_999_000 }]);
  });

  it("does not record a blocked payment", async () => {
    const { store, rows } = ledgerStore();
    const a = await start(
      async () => ({
        ...clean,
        drafts: [{ code: "KNOWN_MALICIOUS_ADDRESS", values: { address: PAYEE } }],
      }),
      [],
      store,
    );
    expect((await post(a, paying())).json().decision).toBe("blocked");
    expect(rows).toHaveLength(0);
  });

  it("treats an unreadable ledger as no history and a new payee", async () => {
    const seen: unknown[] = [];
    const { store } = ledgerStore({
      ledgerView: async () => {
        throw new Error("connection refused");
      },
    });
    const a = await start(
      async (input) => {
        seen.push(input.payment);
        return clean;
      },
      [],
      store,
    );
    const res = await post(a, paying());
    expect(res.json().sources).toContainEqual({ name: "payment-ledger", status: "unavailable" });
    expect(res.json().findings.map((f: { code: string }) => f.code)).toContain("X402_NEW_PAYEE");
    expect(seen[0]).not.toHaveProperty("spendHistory");
  });

  it("gives no verdict when the ledger keeps changing under it", async () => {
    let judged = 0;
    const { store, rows } = ledgerStore({ recordPayment: async () => "stale" as const });
    const a = await start(
      async () => {
        judged++;
        return clean;
      },
      [],
      store,
    );
    const res = await post(a, paying());
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("ledger_busy");
    expect(judged).toBe(5);
    expect(rows).toHaveLength(0);
  });

  it("gives no verdict when an allowed payment cannot be recorded", async () => {
    const { store } = ledgerStore({
      recordPayment: async () => {
        throw new Error("disk full");
      },
    });
    const res = await post(await start(undefined, [], store), paying());
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("store_unavailable");
  });

  it("does not warn on a payee the owner pinned for the site", async () => {
    const { createPolicy } = await import("@baret/core");
    const { policyContext } = await import("@baret/chains");
    const policy = createPolicy("balanced", policyContext(MONAD));
    policy.core.x402.merchants = [
      {
        origin: "https://shop.example",
        payTo: [`eip155:10143:${PAYEE.toLowerCase()}`],
        maxPrice: [],
      },
    ];
    const { store } = ledgerStore();
    const res = await post(await start(undefined, [], store), paying({ policy }));
    expect(res.json().findings).toEqual([]);
  });

  describe("a site that changes where it is paid (TB.24c)", () => {
    const OTHER = "0x00000000000000000000000000000000000000C3";
    const to = (payTo: string, extra: Record<string, unknown> = {}) => {
      const body = paying();
      return {
        ...body,
        payment: {
          ...body.payment,
          ...extra,
          requirements: { ...body.payment.requirements, payTo },
        },
      };
    };
    const codes = (r: { json(): { findings: { code: string }[] } }) =>
      r.json().findings.map((f) => f.code);

    it("warns when a managed key's site names another account than the one it was paid at", async () => {
      const { store } = ledgerStore();
      const a = await start(undefined, [], store);
      await post(a, paying());
      const res = await post(a, to(OTHER));
      expect(res.json().decision).toBe("caution");
      expect(codes(res)).toEqual(["X402_PAYEE_CHANGED"]);
      expect(res.json().findings[0].values).toMatchObject({
        origin: "https://shop.example",
        recipient: OTHER,
        previous: PAYEE.toLowerCase(),
      });
    });

    it("does not let the agent's own list hide the change from Baret's ledger", async () => {
      const { store } = ledgerStore();
      const a = await start(undefined, [], store);
      await post(a, paying());
      const res = await post(a, to(OTHER, { previousPayees: [OTHER] }));
      expect(codes(res)).toEqual(["X402_PAYEE_CHANGED"]);
    });

    it("reads the caller's list for a key without Baret's ledger", async () => {
      const a = await start(undefined, ["k1"]);
      const changed = await post(a, to(OTHER, { previousPayees: [PAYEE] }), "k1");
      expect(codes(changed)).toEqual(["X402_PAYEE_CHANGED"]);
      const same = await post(a, to(OTHER, { previousPayees: [OTHER.toLowerCase()] }), "k1");
      expect(codes(same)).toEqual([]);
    });
  });

  it("leaves owner keys stateless, with the caller's history", async () => {
    const { store, rows } = ledgerStore();
    const res = await post(await start(undefined, ["k1"], store), paying(), "k1");
    expect(res.json().decision).toBe("safe");
    expect(res.json().sources).not.toContainEqual(
      expect.objectContaining({ name: "payment-ledger" }),
    );
    expect(rows).toHaveLength(0);
  });
});

describe("the owner's policy bound to a managed key (TB.3c)", () => {
  const body = { chain: "eip155:10143", request: { kind: "call" }, policyTemplate: "permissive" };
  async function bound(stored: unknown) {
    const { createPolicy } = await import("@baret/core");
    const { policyContext } = await import("@baret/chains");
    const strict = createPolicy("strict", policyContext(MONAD));
    const policies: unknown[] = [];
    const store = {
      ...keyStore,
      countCheck: async () => {},
      keyPolicy: async () => (stored === "strict" ? strict : stored),
    };
    const a = await start(
      async (input) => {
        policies.push(input.policy);
        return clean;
      },
      ["k1"],
      store,
    );
    return { a, policies, strict };
  }
  const post = (a: FastifyInstance, key: string) =>
    a.inject({ method: "POST", url: "/v1/analyze", payload: body, headers: { "x-api-key": key } });

  it("tells the key which assets it may pay in, and nothing else (TB.24h-2)", async () => {
    const read = (a: FastifyInstance, key: string, chain = MONAD.id) =>
      a.inject({ url: `/v1/key/policy?chain=${chain}`, headers: { "x-api-key": key } });
    const { a, strict } = await bound("strict");
    expect((await read(a, MANAGED)).json()).toEqual({
      chain: MONAD.id,
      bound: true,
      allowedAssets: strict.core.x402.allowedAssets,
    });
    expect((await read(a, MANAGED, "monad")).statusCode).toBe(400);
    expect((await read(a, "k1")).json().error.code).toBe("managed_key_required");
    const none = await bound(null);
    expect((await read(none.a, MANAGED)).json()).toMatchObject({
      bound: false,
      allowedAssets: null,
    });
    const broken = await bound({ version: 1 });
    expect((await read(broken.a, MANAGED)).statusCode).toBe(503);
  });

  it("judges a request with the key's policy, not the template it sends", async () => {
    const { a, policies, strict } = await bound("strict");
    const res = await post(a, MANAGED);
    expect(res.statusCode).toBe(200);
    expect(policies[0]).toEqual(strict);
    expect(res.json().sources).toContainEqual({ name: "key-policy", status: "ok" });
  });

  it("ignores the single rules the agent changes too (ADR-0040)", async () => {
    const { a, policies, strict } = await bound("strict");
    const send = (key: string) =>
      a.inject({
        method: "POST",
        url: "/v1/analyze",
        payload: { ...body, policyChanges: { "evm.maxGas": 7 } },
        headers: { "x-api-key": key },
      });
    expect((await send(MANAGED)).statusCode).toBe(200);
    expect(policies[0]).toEqual(strict);
    // An owner key has no bound policy, so its changes count.
    expect((await send("k1")).statusCode).toBe(200);
    expect(policies[1]).toMatchObject({ evm: { maxGas: 7, blockPermit: false } });
  });

  it("leaves the request's policy when none is bound, and owner keys alone", async () => {
    const { a, policies } = await bound(null);
    await post(a, MANAGED);
    await post(a, "k1");
    expect((policies[0] as { core: { maxLossPercent: unknown } }).core.maxLossPercent).toBeNull();
    expect((policies[1] as { core: { maxLossPercent: unknown } }).core.maxLossPercent).toBeNull();
  });

  it("gives no verdict when the bound policy cannot be read or is not a policy", async () => {
    const { a } = await bound({ version: 1 });
    expect((await post(a, MANAGED)).statusCode).toBe(503);
    await a.close();
    const down = await start(undefined, [], {
      ...keyStore,
      keyPolicy: async () => {
        throw new Error("connection refused");
      },
    });
    const res = await post(down, MANAGED);
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("store_unavailable");
  });
});
