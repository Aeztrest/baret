import { getChain } from "@baret/chains";
import type { AdapterResult, ChainConfig } from "@baret/core";
import { createEngine } from "@baret/engine";
import { MigrationError, Store } from "@baret/store";
import { pgliteSql } from "@baret/store/testing";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { buildApp } from "./app.js";
import { StoreGate, StoreNotReadyError } from "./store-gate.js";

/** ADR-0017: the API starts with or without its database. */
const silent = { info: () => {}, error: () => {} };
const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(check()).toBe(true);
};

const stores: Store[] = [];
const gates: StoreGate[] = [];
let app: FastifyInstance | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
  for (const g of gates.splice(0)) g.stop();
  await Promise.all(stores.splice(0).map((s) => s.close()));
});

/** A real store whose first `fails` migrations fail as if the database were not there. */
async function flakyStore(fails: number) {
  const store = new Store(await pgliteSql());
  stores.push(store);
  let left = fails;
  const migrate = vi.fn(async () => {
    if (left-- > 0) throw new Error("connect ECONNREFUSED");
    return store.migrate();
  });
  const inner = {
    migrate,
    ping: () => store.ping(),
    findApiKey: (k: string) => store.findApiKey(k),
    countCheck: (id: string, chain: string) => store.countCheck(id, chain),
    usageOf: (id: string, days: number) => store.usageOf(id, days),
    countLookup: (id: string, route: Parameters<Store["countLookup"]>[1]) =>
      store.countLookup(id, route),
    lookupsOf: (id: string, days: number) => store.lookupsOf(id, days),
    logCheck: (e: Parameters<Store["logCheck"]>[0]) => store.logCheck(e),
    monthUsage: (id: string) => store.monthUsage(id),
    quotaUsage: (id: string) => store.quotaUsage(id),
    reputationOf: (chain: string, address: string) => store.reputationOf(chain, address),
    ledgerView: (id: string, payee: { chain: string; payTo: string; origin: string }) =>
      store.ledgerView(id, payee),
    recordPayment: (...a: Parameters<Store["recordPayment"]>) => store.recordPayment(...a),
    keyPolicy: (id: string, chain: string) => store.keyPolicy(id, chain),
    approvalUsable: (k: string, id: string, h: string) => store.approvalUsable(k, id, h),
    consumeApproval: (k: string, id: string, h: string) => store.consumeApproval(k, id, h),
  };
  return { store, inner, migrate };
}

describe("StoreGate", () => {
  it("is closed until migrations pass, then retries until they do", async () => {
    const { store, inner, migrate } = await flakyStore(2);
    const gate = new StoreGate(inner, 10);
    gates.push(gate);
    await gate.start(silent);
    expect(gate.isReady).toBe(false);
    expect(await gate.ping()).toBe(false);
    await expect(gate.findApiKey("bk_x")).rejects.toThrow(StoreNotReadyError);
    await expect(gate.logCheck({} as never)).rejects.toThrow(StoreNotReadyError);
    await until(() => gate.isReady);
    expect(migrate).toHaveBeenCalledTimes(3);
    const { key } = await store.createApiKey("pilot");
    expect(await gate.findApiKey(key)).toMatchObject({ label: "pilot" });
    expect(await gate.ping()).toBe(true);
  });

  it("guards every store method behind readiness", async () => {
    const { store, inner } = await flakyStore(1);
    const gate = new StoreGate(Object.assign(inner, { listPlans: () => store.listPlans() }), 10);
    gates.push(gate);
    const guarded = gate.guarded<Pick<Store, "listPlans">>();
    await gate.start(silent);
    await expect(guarded.listPlans()).rejects.toThrow(StoreNotReadyError);
    await until(() => gate.isReady);
    expect((await guarded.listPlans()).map((p) => p.name)).toEqual([
      "free",
      "starter",
      "builder",
      "growth",
      "scale",
      "unlimited",
    ]);
  });

  it("does not retry a schema the code does not know", async () => {
    const migrate = vi.fn(async () => {
      throw new MigrationError("the database has migration 9");
    });
    const gate = new StoreGate({ migrate } as never, 5);
    gates.push(gate);
    await gate.start(silent);
    await new Promise((r) => setTimeout(r, 40));
    expect(migrate).toHaveBeenCalledTimes(1);
    expect(gate.isReady).toBe(false);
  });

  it("stops retrying on stop", async () => {
    const { inner, migrate } = await flakyStore(100);
    const gate = new StoreGate(inner, 5);
    await gate.start(silent);
    gate.stop();
    await new Promise((r) => setTimeout(r, 40));
    expect(migrate).toHaveBeenCalledTimes(1);
  });
});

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
const body = {
  chain: "eip155:10143",
  request: { kind: "call", tx: { from: "0x00000000000000000000000000000000000000a1" } },
};

describe("the API without its database", () => {
  it("keeps serving what does not need the store, refuses managed keys, and recovers", async () => {
    const { store, inner } = await flakyStore(1);
    // The tables exist; the gate still sees the database as down on its first try.
    await store.migrate();
    const { key } = await store.createApiKey("pilot");
    const gate = new StoreGate(inner, 20);
    gates.push(gate);
    app = await buildApp({
      config: {
        logLevel: "silent",
        apiKeys: [],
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
            analyze: async () => clean,
            health: async () => ({ reachable: true, rightChain: true, simulation: "trace" }),
          },
        },
        chains: [MONAD],
        verdictTtlSeconds: 30,
      }),
      health: async () => ({ reachable: true, rightChain: true, simulation: "trace" }),
      store: gate,
      checkLog: true,
    });
    await gate.start(silent);
    const a = app;
    const analyze = (headers: Record<string, string> = {}) =>
      a.inject({ method: "POST", url: "/v1/analyze", payload: body, headers });

    // Down: open checks and health still answer; a managed key is never let through.
    expect(gate.isReady).toBe(false);
    expect((await a.inject({ url: "/health" })).statusCode).toBe(200);
    expect((await analyze()).statusCode).toBe(200);
    const refused = await analyze({ "x-api-key": key });
    expect(refused.statusCode).toBe(503);
    expect(refused.json().error.code).toBe("store_unavailable");
    const ready = await a.inject({ url: "/health/ready" });
    expect(ready.statusCode).toBe(503);
    expect(ready.json().store).toBe("unreachable");

    // Back: the key works and is counted; checks are logged again.
    await until(() => gate.isReady);
    expect((await analyze({ "x-api-key": key })).statusCode).toBe(200);
    expect((await a.inject({ url: "/health/ready" })).json().store).toBe("ok");
    const usage = await a.inject({ url: "/v1/usage", headers: { "x-api-key": key } });
    expect(usage.json().total).toBe(1);
    const logged = (await store.sql.query("SELECT caller FROM check_log")).rows;
    expect(logged).toEqual([{ caller: "managed" }]);
  });
});
