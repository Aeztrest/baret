import { getChain } from "@baret/chains";
import { type AdapterResult, type ChainConfig, ChainUnavailableError } from "@baret/core";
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
let checkLog = true;

let store: Store;
let app: FastifyInstance;
let key: string;

beforeEach(async (ctx) => {
  answer = async () => clean;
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
          health: async () => ({ reachable: true, rightChain: true, simulation: "trace" }),
        },
      },
      chains: [MONAD],
      verdictTtlSeconds: 30,
    }),
    health: async () => ({ reachable: true, rightChain: true, simulation: "trace" }),
    store,
    checkLog,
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
      days: 30,
      total: 2,
      usage: [{ day: today, chain: "eip155:10143", checks: 2 }],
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

  it("still answers the verdict when counting fails", async () => {
    await store.sql.query("DROP TABLE usage_daily");
    expect((await analyze(key)).statusCode).toBe(200);
    expect((await usage(key)).json().error.code).toBe("store_unavailable");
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
