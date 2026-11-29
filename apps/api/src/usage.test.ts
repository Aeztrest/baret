import { getChain } from "@baret/chains";
import { type AdapterResult, type ChainConfig, ChainUnavailableError } from "@baret/core";
import { createEngine } from "@baret/engine";
import { Store } from "@baret/store";
import { pgliteSql } from "@baret/store/testing";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildApp } from "./app.js";

/** Usage metering (TP.4) against a real store: PGlite behind @baret/store. */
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

let store: Store;
let app: FastifyInstance;
let key: string;

beforeEach(async () => {
  answer = async () => clean;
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
