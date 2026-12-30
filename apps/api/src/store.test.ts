import { getChain } from "@baret/chains";
import {
  type AdapterResult,
  type AddressSignals,
  type ChainConfig,
  ChainUnavailableError,
  InvalidRequestError,
} from "@baret/core";
import { createEngine } from "@baret/engine";
import { Store } from "@baret/store";
import { pgliteSql } from "@baret/store/testing";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildApp } from "./app.js";

/** Usage metering (TP.4) and the check log (TP.5) against a real store: PGlite behind @baret/store. */
const MONAD = getChain("eip155:10143") as ChainConfig;
const clean: AdapterResult = {
  drafts: [],
  estimatedChanges: [],
  allowances: [],
  sources: [{ name: "rpc", status: "ok" }],
  pinnedAt: { kind: "block", value: "1" },
  simulation: "trace",
  confidence: "high",
};
let answer: () => Promise<AdapterResult> = async () => clean;
let live: (address: string) => Promise<AddressSignals> = async () => ({
  signals: [],
  facts: {},
  sources: [],
});
let checkLog = true;

let store: Store;
let app: FastifyInstance;
let key: string;

beforeEach(async (ctx) => {
  answer = async () => clean;
  live = async () => ({ signals: [], facts: {}, sources: [] });
  checkLog = !ctx.task.name.includes("[no log]");
  store = new Store(await pgliteSql());
  await store.migrate();
  key = (await store.createApiKey("pilot wallet")).key;
  app = await buildApp({
    config: {
      logLevel: "silent",
      apiKeys: ["owner"],
      corsOrigins: [],
      rateLimitPerMinute: 1000,
      proxyTrust: { directHops: null, edgeHops: null, edgeSecret: null },
    },
    engine: createEngine({
      adapters: {
        evm: {
          family: "evm",
          version: "test",
          requestSchema: z.object({ kind: z.literal("call") }).passthrough(),
          analyze: () => answer(),
          signals: (_chain, address) => live(address),
          health: async () => ({ reachable: true, rightChain: true, simulation: "trace" }),
        },
      },
      chains: [MONAD],
      verdictTtlSeconds: 30,
    }),
    health: async () => ({ reachable: true, rightChain: true, simulation: "trace" }),
    store,
    checkLog,
    threats: { store, ownOrigins: ["https://usebaret.com"] },
    approvals: { store, notifier: null },
  });
});
afterEach(async () => {
  await app.close();
  await store.close();
});

const body = {
  chain: "eip155:10143",
  request: { kind: "call", tx: { from: "0x00000000000000000000000000000000000000a1" } },
};
const analyze = (
  k: string,
  payload: Record<string, unknown> = body,
): Promise<LightMyRequestResponse> =>
  app.inject({ method: "POST", url: "/v1/analyze", payload, headers: { "x-api-key": k } });
const usage = (k: string, query = ""): Promise<LightMyRequestResponse> =>
  app.inject({ url: `/v1/usage${query}`, headers: { "x-api-key": k } });

describe("usage", () => {
  it("counts each verdict for the managed key and shows it to that key", async () => {
    expect((await analyze(key)).statusCode).toBe(200);
    expect((await analyze(key)).statusCode).toBe(200);
    const res = await usage(key);
    expect(res.statusCode).toBe(200);
    const today = new Date().toISOString().slice(0, 10);
    expect(res.json()).toEqual({
      key: { prefix: key.slice(0, 10), label: "pilot wallet" },
      plan: {
        name: "free",
        monthlyChecks: 10_000,
        perMinute: 60,
        usedThisMonth: 2,
        resetsAt: expect.stringMatching(/^\d{4}-\d{2}-01T00:00:00.000Z$/),
      },
      days: 30,
      total: 2,
      usage: [{ day: today, chain: "eip155:10143", checks: 2 }],
      lookups: { total: 0, usage: [] },
    });
  });

  it("does not count an answer that is not a verdict", async () => {
    expect((await analyze(key, { ...body, chain: "eip155:1" })).statusCode).toBe(400);
    answer = async () => {
      throw new ChainUnavailableError("down");
    };
    expect((await analyze(key)).statusCode).toBe(503);
    expect((await usage(key)).json().total).toBe(0);
  });

  it("keeps each key's usage apart and does not count owner calls", async () => {
    const other = (await store.createApiKey("other")).key;
    await analyze(other);
    expect((await analyze("owner")).statusCode).toBe(200);
    expect((await usage(key)).json().total).toBe(0);
    expect((await usage(other)).json().total).toBe(1);
    expect((await usage("owner")).json().error.code).toBe("managed_key_required");
  });

  it("checks the window", async () => {
    expect((await usage(key, "?days=7")).json().days).toBe(7);
    expect((await usage(key, "?days=0")).statusCode).toBe(400);
    expect((await usage(key, "?days=91")).statusCode).toBe(400);
    expect((await usage(key, "?days=x")).statusCode).toBe(400);
  });

  it("still answers the verdict when counting fails (a key with no quota to read)", async () => {
    await store.setKeyPlan(key.slice(0, 10), "unlimited");
    await store.sql.query("DROP TABLE usage_daily");
    expect((await analyze(key)).statusCode).toBe(200);
    expect((await usage(key)).json().error.code).toBe("store_unavailable");
  });
});

describe("plan limits (TP.7)", () => {
  const fill = async (n: number) => {
    const [k] = await store.listApiKeys();
    await store.sql.query(
      "INSERT INTO usage_daily (key_id, chain, day, checks) VALUES ($1, 'eip155:10143', $2, $3)",
      [k?.id, new Date().toISOString().slice(0, 10), n],
    );
  };

  it("refuses a verdict once the month's quota is used up, and says when it resets", async () => {
    await fill(9_999);
    expect((await analyze(key)).statusCode).toBe(200);
    const over = await analyze(key);
    expect(over.statusCode).toBe(429);
    expect(over.json().error).toMatchObject({
      code: "monthly_limit",
      details: { plan: "free", limit: 10_000, used: 10_000 },
    });
    // Usage stays readable, and an unlimited key is never stopped.
    expect((await usage(key)).json().plan.usedThisMonth).toBe(10_000);
    await store.setKeyPlan(key.slice(0, 10), "unlimited");
    expect((await analyze(key)).statusCode).toBe(200);
  });

  it("does not stop owner keys or open calls", async () => {
    await fill(50_000);
    expect((await analyze("owner")).statusCode).toBe(200);
  });

  it("answers 503, never a free verdict, when the quota cannot be read", async () => {
    await store.sql.query("DROP TABLE usage_daily");
    const res = await analyze(key);
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("store_unavailable");
  });
});

const logged = async () =>
  (await store.sql.query("SELECT * FROM check_log ORDER BY id")).rows as Record<string, unknown>[];

describe("check log", () => {
  it("keeps each call as received and as answered, with its caller and client", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/analyze",
      payload: body,
      headers: { "x-api-key": key, "user-agent": "pilot-sdk/1", origin: "https://shop.example" },
      remoteAddress: "203.0.113.9",
    });
    expect(res.statusCode).toBe(200);
    const [row] = await logged();
    expect(row).toMatchObject({
      caller: "managed",
      status: 200,
      chain: "eip155:10143",
      decision: res.json().decision,
      client_ip: "203.0.113.9",
      user_agent: "pilot-sdk/1",
      origin: "https://shop.example",
      request: body,
      response: res.json(),
    });
    expect(row?.key_id).toBe((await store.listApiKeys())[0]?.id);
    expect(row?.duration_ms).toBeGreaterThanOrEqual(0);
  });

  it("keeps refused calls too, with the error the caller got", async () => {
    await analyze("owner", { ...body, chain: "eip155:1" });
    answer = async () => {
      throw new ChainUnavailableError("down");
    };
    await analyze("owner");
    const rows = await logged();
    expect(rows.map((r) => [r.caller, r.status, r.decision])).toEqual([
      ["owner", 400, null],
      ["owner", 503, null],
    ]);
    expect(rows[1]?.response).toMatchObject({ error: { code: "rpc_unavailable" } });
  });

  it("logs only /v1/analyze", async () => {
    await usage(key);
    await app.inject({ url: "/v1/chains", headers: { "x-api-key": key } });
    expect(await logged()).toEqual([]);
  });

  it("logs nothing when it is off [no log]", async () => {
    expect((await analyze(key)).statusCode).toBe(200);
    expect(await logged()).toEqual([]);
  });

  it("still answers the verdict when the log cannot be written", async () => {
    await store.sql.query("DROP TABLE check_log");
    expect((await analyze(key)).statusCode).toBe(200);
  });
});

describe("reputation (TP.8)", () => {
  const lookup = (k: string | null, query: string): Promise<LightMyRequestResponse> =>
    app.inject({ url: `/v1/reputation${query}`, headers: k ? { "x-api-key": k } : {} });

  it("answers what the log has seen of an address, for a key holder only", async () => {
    await store.logCheck({
      caller: "anonymous",
      keyId: null,
      status: 200,
      chain: "near:testnet",
      decision: "blocked",
      durationMs: 1,
      engineVersion: "0.2.0",
      requestId: "r",
      clientIp: "203.0.113.1",
      userAgent: null,
      origin: null,
      request: {},
      response: {
        decision: "blocked",
        findings: [
          {
            code: "KNOWN_MALICIOUS_ADDRESS",
            severity: "critical",
            blocking: true,
            values: { recipient: "drain-it-all.testnet" },
          },
        ],
      },
    });
    const q = "?chain=near:testnet&address=drain-it-all.testnet";
    const res = await lookup(key, q);
    expect(res.statusCode).toBe(200);
    expect(res.json().seen).toMatchObject({
      named: 1,
      blocking: 1,
      codes: [{ code: "KNOWN_MALICIOUS_ADDRESS", named: 1, blocking: 1 }],
    });
    expect((await lookup("owner", q)).statusCode).toBe(200);
    expect((await lookup(null, q)).statusCode).toBe(401);
  });

  it("checks its query and is not stopped by the plan limit", async () => {
    expect((await lookup(key, "?chain=near&address=x")).statusCode).toBe(400);
    expect((await lookup(key, "?chain=near:testnet")).statusCode).toBe(400);
    await store.sql.query(
      "INSERT INTO usage_daily (key_id, chain, day, checks) SELECT id, 'near:testnet', current_date, 10000 FROM api_keys",
    );
    expect((await lookup(key, "?chain=near:testnet&address=x.testnet")).json().seen.named).toBe(0);
  });
});

describe("live signals in reputation (TP.8a)", () => {
  const lookup = (address: string, chain = "eip155:10143") =>
    app.inject({
      url: `/v1/reputation?chain=${chain}&address=${address}`,
      headers: { "x-api-key": key },
    });

  it("adds what the chain says now beside what the log has seen", async () => {
    live = async (address) => ({
      signals: [{ code: "KNOWN_MALICIOUS_ADDRESS", values: { address } }],
      facts: { hasCode: false },
      sources: [{ name: "reputation-registry", status: "ok" }],
    });
    const res = await lookup("0xd4a1000000000000000000000000000000000001");
    expect(res.statusCode).toBe(200);
    expect(res.json().live).toEqual({
      status: "ok",
      signals: [
        {
          code: "KNOWN_MALICIOUS_ADDRESS",
          values: { address: "0xd4a1000000000000000000000000000000000001" },
        },
      ],
      facts: { hasCode: false },
      sources: [{ name: "reputation-registry", status: "ok" }],
    });
  });

  it("is unavailable when the chain cannot be read, unsupported off this API, 400 for a bad address", async () => {
    live = async () => {
      throw new Error("rpc down");
    };
    const down = await lookup("0xd4a1000000000000000000000000000000000001");
    expect(down.statusCode).toBe(200);
    expect(down.json().live).toMatchObject({ status: "unavailable", signals: [] });
    expect((await lookup("x.testnet", "near:testnet")).json().live.status).toBe("unsupported");
    live = async () => {
      throw new InvalidRequestError("`address` must be a 0x address");
    };
    const bad = await lookup("alice.near");
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe("invalid_request");
  });
});

describe("data reads are metered (TP.8b)", () => {
  it("counts a managed key's 200 reputation and feed reads apart from its checks", async () => {
    const pilot = (await store.createApiKey("pilot", "unlimited")).key;
    const get = (url: string, k: string) => app.inject({ url, headers: { "x-api-key": k } });
    await get(
      "/v1/reputation?chain=eip155:10143&address=0x00000000000000000000000000000000000000a1",
      pilot,
    );
    await get("/v1/threats", pilot);
    await get("/v1/threats", pilot);
    await get("/v1/threats/stats", pilot);
    await get("/v1/threats?class=nope", pilot); // 400: not counted
    await get("/v1/threats", "owner"); // owner: not counted
    const usage = (await get("/v1/usage", pilot)).json();
    expect(usage.total).toBe(0);
    expect(usage.lookups.total).toBe(4);
    expect(
      Object.fromEntries(
        usage.lookups.usage.map((r: { route: string; lookups: number }) => [r.route, r.lookups]),
      ),
    ).toEqual({ reputation: 1, threats: 2, threats_stats: 1 });
  });
});

describe("per-key rate limit (TP.7a)", () => {
  it("allows the plan's requests a minute per key, then 429 with the key's headers", async () => {
    await store.sql.query(
      "INSERT INTO plans (name, monthly_checks, per_minute) VALUES ('tiny', NULL, 2)",
    );
    const tiny = (await store.createApiKey("tiny", "tiny")).key;
    const first = await usage(tiny);
    expect(first.statusCode).toBe(200);
    expect(first.headers["x-ratelimit-limit"]).toBe("2");
    expect(first.headers["x-ratelimit-remaining"]).toBe("1");
    expect(first.headers["x-request-id"]).toBeTruthy();
    expect(first.json().plan.perMinute).toBe(2);
    expect((await analyze(tiny)).statusCode).toBe(200);
    const over = await analyze(tiny);
    expect(over.statusCode).toBe(429);
    expect(over.json().error).toMatchObject({
      code: "rate_limited",
      details: { scope: "key", plan: "tiny", limit: 2 },
    });
    expect(Number(over.headers["retry-after"])).toBeGreaterThan(0);
    // Another key, same IP, is not touched; nor is the owner.
    expect((await analyze(key)).statusCode).toBe(200);
    expect((await analyze("owner")).statusCode).toBe(200);
  });
});

describe("an account's keys share its limits (TP.7b)", () => {
  it("stops every key at the account's quota, a new one too", async () => {
    const a = await store.signIn("github", "1", "a");
    const one = await store.createAccountKey(a.id, "one");
    const two = await store.createAccountKey(a.id, "two");
    await store.sql.query(
      "INSERT INTO usage_daily (key_id, chain, day, checks) VALUES ($1, 'eip155:10143', $2, 9999)",
      [one.row.id, new Date().toISOString().slice(0, 10)],
    );
    expect((await analyze(two.key)).statusCode).toBe(200);
    await store.revokeAccountKey(a.id, one.row.id);
    const three = await store.createAccountKey(a.id, "three");
    for (const k of [two.key, three.key]) {
      const over = await analyze(k);
      expect(over.statusCode).toBe(429);
      expect(over.json().error).toMatchObject({ code: "monthly_limit", details: { used: 10_000 } });
    }
    expect((await usage(three.key)).json().plan.usedThisMonth).toBe(10_000);
    expect((await analyze(key)).statusCode).toBe(200);
  });

  it("shares the requests a minute", async () => {
    await store.sql.query(
      "INSERT INTO plans (name, monthly_checks, per_minute) VALUES ('tiny', NULL, 2)",
    );
    const a = await store.signIn("github", "1", "a");
    const one = await store.createAccountKey(a.id, "one");
    const two = await store.createAccountKey(a.id, "two");
    await store.setKeyPlan(one.row.id, "tiny");
    expect((await usage(one.key)).statusCode).toBe(200);
    expect((await usage(two.key)).statusCode).toBe(200);
    const over = await usage(one.key);
    expect(over.statusCode).toBe(429);
    expect(over.json().error.details).toMatchObject({ scope: "account", plan: "tiny", limit: 2 });
  });
});

describe("threat feed (TP.12)", () => {
  const DRAINER = "0xd4a1000000000000000000000000000000000001";
  const TOKEN = "0x70ce000000000000000000000000000000000002";
  const blockedBy = (spender: string) => async (): Promise<AdapterResult> => ({
    ...clean,
    drafts: [{ code: "APPROVAL_TO_WALLET", values: { spender, contract: TOKEN } }],
  });
  const feed = (k: string | null, query = "") =>
    app.inject({ url: `/v1/threats${query}`, headers: k ? { "x-api-key": k } : {} });

  it("serves the code catalogue without a key, with each indicator's class", async () => {
    const res = await app.inject({ url: "/v1/codes" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.codes.find((c: { code: string }) => c.code === "APPROVAL_TO_WALLET")).toMatchObject(
      { severity: "high", threat: { class: "allowance-phishing", indicatorKeys: ["spender"] } },
    );
    expect(body.codes.find((c: { code: string }) => c.code === "APPROVAL_UNLIMITED").threat).toBe(
      null,
    );
  });

  it("is for owner keys and plans with the feed: 401 without a key, 403 on Free", async () => {
    expect((await feed(null)).statusCode).toBe(401);
    const free = await feed(key);
    expect(free.statusCode).toBe(403);
    expect(free.json().error).toMatchObject({ code: "plan_required", details: { plan: "free" } });
    expect((await feed("owner")).statusCode).toBe(200);
    const pilot = (await store.createApiKey("pilot", "unlimited")).key;
    expect((await feed(pilot, "?include=own")).json().error.code).toBe("owner_only");
  });

  it("lists what customers' checks flagged, as JSON, NDJSON or CSV, never the victim's token", async () => {
    answer = blockedBy(DRAINER);
    expect((await analyze(key)).statusCode).toBe(200);
    // The owner's own check is not threat intelligence.
    answer = blockedBy("0x0000000000000000000000000000000000000bad");
    expect((await analyze("owner")).statusCode).toBe(200);
    const pilot = (await store.createApiKey("pilot", "unlimited")).key;
    const json = await feed(pilot, "?chain=eip155:10143");
    expect(json.statusCode).toBe(200);
    expect(json.json()).toEqual({
      indicators: [
        {
          chain: "eip155:10143",
          address: DRAINER,
          classes: ["allowance-phishing"],
          confidence: "low",
          seen: expect.objectContaining({ named: 1, callers: 1 }),
          codes: [
            {
              code: "APPROVAL_TO_WALLET",
              class: "allowance-phishing",
              named: 1,
              blocking: expect.any(Number),
            },
          ],
        },
      ],
      nextCursor: null,
    });
    expect(JSON.stringify(json.json())).not.toContain(TOKEN);
    const own = await feed("owner", "?include=own");
    expect(own.json().indicators).toHaveLength(2);
    const nd = await feed(pilot, "?format=ndjson");
    expect(nd.headers["content-type"]).toContain("application/x-ndjson");
    expect(JSON.parse(nd.body.trim()).address).toBe(DRAINER);
    const csv = await feed(pilot, "?format=csv&class=allowance-phishing");
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.body.split("\r\n")[0]).toBe(
      "chain,address,confidence,classes,codes,named,blocking,callers,first_seen,last_seen",
    );
    expect(csv.body).toContain(
      `eip155:10143,${DRAINER},low,allowance-phishing,APPROVAL_TO_WALLET,1,`,
    );
    const stats = await app.inject({
      url: "/v1/threats/stats?days=7",
      headers: { "x-api-key": pilot },
    });
    expect(stats.json()).toMatchObject({
      days: 7,
      findings: 1,
      indicators: 1,
      byClass: [{ class: "allowance-phishing", findings: 1, codes: ["APPROVAL_TO_WALLET"] }],
    });
  });

  it("refuses a bad query with the field it is about", async () => {
    for (const q of [
      "?class=rugpull",
      "?limit=5000",
      "?chain=mainnet",
      "?cursor=zzz",
      "?since=yesterday",
      "?x=1",
    ]) {
      const res = await feed("owner", q);
      expect(res.statusCode, q).toBe(400);
      expect(res.json().error.code).toBe("invalid_request");
    }
  });
});

describe("OpenAPI document", () => {
  it("is public, names this host, and every path in it is a route of this API", async () => {
    const res = await app.inject({
      url: "/v1/openapi.json",
      headers: { host: "api.example.test" },
    });
    expect(res.statusCode).toBe(200);
    const doc = res.json();
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.servers).toEqual([{ url: "http://api.example.test" }]);
    for (const [path, ops] of Object.entries(doc.paths as Record<string, object>)) {
      for (const method of Object.keys(ops)) {
        expect(
          // OpenAPI writes a path parameter as {id}, Fastify as :id.
          app.hasRoute({
            method: method.toUpperCase() as "GET",
            url: path.replace(/\{(\w+)\}/g, ":$1"),
          }),
          `${method} ${path}`,
        ).toBe(true);
      }
    }
    // Every $ref points at a schema the document defines.
    for (const [, name] of JSON.stringify(doc).matchAll(/"#\/components\/schemas\/([A-Za-z]+)"/g)) {
      expect(doc.components.schemas, name).toHaveProperty(name as string);
    }
  });

  it("describes the answers this API really gives", async () => {
    const { responseSchemas: s } = await import("./openapi.js");
    const get = (url: string, k: string | null = "owner") =>
      app.inject({ url, headers: k ? { "x-api-key": k } : {} });
    answer = async () => ({
      ...clean,
      drafts: [
        {
          code: "APPROVAL_TO_WALLET",
          values: {
            spender: "0xd4a1000000000000000000000000000000000001",
            contract: "0x70ce000000000000000000000000000000000002",
          },
        },
      ],
    });
    await analyze(key);
    s.Usage.parse((await get("/v1/usage", key)).json());
    s.Chains.parse((await get("/v1/chains")).json());
    s.Codes.parse((await get("/v1/codes", null)).json());
    s.Reputation.parse(
      (
        await get(
          "/v1/reputation?chain=eip155:10143&address=0xd4a1000000000000000000000000000000000001",
        )
      ).json(),
    );
    const page = s.ThreatPage.parse((await get("/v1/threats")).json());
    expect(page.indicators).toHaveLength(1);
    s.ThreatStats.parse((await get("/v1/threats/stats")).json());
    s.Error.parse((await get("/v1/threats", key)).json());
  });
});
