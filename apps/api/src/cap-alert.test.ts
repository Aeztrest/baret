import { getChain, policyContext } from "@baret/chains";
import { type AdapterResult, type ChainConfig, createPolicy } from "@baret/core";
import { createEngine } from "@baret/engine";
import { Store } from "@baret/store";
import { pgliteSql } from "@baret/store/testing";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { buildApp } from "./app.js";
import type { CapAlert } from "./cap-alert.js";
import { capAlertMail, OwnerUnreachableError } from "./owner-mail.js";

/** Caps under concurrent payments (TB.3d) and the approaching-limit alert (TB.24g-4). */
const MONAD = getChain("eip155:10143") as ChainConfig;
const USDC = MONAD.usdc?.id as string;
const clean: AdapterResult = {
  drafts: [],
  estimatedChanges: [],
  allowances: [],
  sources: [{ name: "rpc", status: "ok" }],
  pinnedAt: { kind: "block", value: "1" },
  simulation: "trace",
  confidence: "high",
};
const DAY_CAP = 10_000_000n;

let store: Store;
let app: FastifyInstance;
let key: string;
let alerts: CapAlert[];
let notify: (a: CapAlert) => Promise<void>;

beforeEach(async () => {
  store = new Store(await pgliteSql());
  await store.migrate();
  key = (await store.createApiKey("pilot agent")).key;
  alerts = [];
  notify = async (a) => void alerts.push(a);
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
          // The daily cap as the family adapters apply it, after a pause that lets
          // concurrent checks overlap.
          analyze: async (input) => {
            await new Promise((r) => setTimeout(r, 20));
            const spent = (input.payment?.spendHistory ?? [])
              .filter((s) => s.timestamp <= input.now)
              .reduce((n, s) => n + BigInt(s.amount), 0n);
            const total = spent + BigInt(input.payment?.requirements.amount ?? 0);
            return total > DAY_CAP
              ? {
                  ...clean,
                  drafts: [
                    {
                      code: "X402_DAILY_CAP_EXCEEDED",
                      values: {},
                      rule: "core.x402.caps" as const,
                    },
                  ],
                }
              : clean;
          },
          health: async () => ({ reachable: true, rightChain: true, simulation: "trace" }),
        },
      },
      chains: [MONAD],
      verdictTtlSeconds: 30,
    }),
    health: async () => ({ reachable: true, rightChain: true, simulation: "trace" }),
    store,
    capAlerts: { store, notify: (a) => notify(a) },
  });
});
afterEach(async () => {
  await app.close();
  await store.close();
});

let nonce = 0;
const pay = (amount: string, alertAtPercent: number | null = 80) => {
  const policy = createPolicy("balanced", policyContext(MONAD));
  policy.core.x402.caps = policy.core.x402.caps.map((c) => ({
    ...c,
    perDay: DAY_CAP.toString(),
    alertAtPercent,
  }));
  return app.inject({
    method: "POST",
    url: "/v1/analyze",
    headers: { "x-api-key": key },
    payload: {
      chain: MONAD.id,
      request: { kind: "call", n: nonce++ },
      policy,
      payment: {
        origin: "https://shop.example/report",
        requirements: {
          scheme: "exact",
          network: MONAD.id,
          payTo: "0x00000000000000000000000000000000000000B2",
          asset: USDC,
          amount,
        },
      },
    },
  });
};

describe("concurrent payments of one key (TB.3d)", () => {
  it("never lets a burst pass the daily cap together", async () => {
    const answers = await Promise.all(Array.from({ length: 8 }, () => pay("3000000", null)));
    const decisions = answers.map((r) => r.json().decision);
    expect(answers.map((r) => r.statusCode)).toEqual(Array(8).fill(200));
    // 3 x 3 USDC fit in 10; the fourth does not.
    expect(decisions.filter((d) => d !== "blocked")).toHaveLength(3);
  });
});

describe("approaching-limit alert (TB.24g-4)", () => {
  it("tells the owner once when spending reaches their share of the daily cap", async () => {
    await pay("5000000");
    await pay("3000000"); // 80%
    await vi.waitFor(() => expect(alerts).toHaveLength(1));
    expect(alerts[0]).toMatchObject({
      keyLabel: "pilot agent",
      chain: MONAD.id,
      asset: USDC,
      spent: "8000000",
      cap: "10000000",
    });
    await pay("1000000");
    await new Promise((r) => setTimeout(r, 50));
    expect(alerts).toHaveLength(1);
  });

  it("is off without a share, and a blocked payment does not raise it", async () => {
    await pay("9000000", null);
    await pay("9000000"); // over the cap: blocked
    await new Promise((r) => setTimeout(r, 50));
    expect(alerts).toHaveLength(0);
  });

  it("tries again with the next payment when the e-mail was not sent, and never fails a verdict", async () => {
    let calls = 0;
    notify = async () => {
      calls++;
      throw calls === 1 ? new Error("mail service down") : new OwnerUnreachableError("none");
    };
    expect((await pay("8000000")).statusCode).toBe(200);
    await vi.waitFor(() => expect(calls).toBe(1));
    await new Promise((r) => setTimeout(r, 50));
    expect((await pay("1000000")).statusCode).toBe(200);
    await vi.waitFor(() => expect(calls).toBe(2));
  });

  it("writes the e-mail in the asset's units", () => {
    const m = capAlertMail(
      "o@example.com",
      {
        keyId: "k",
        keyLabel: "pilot agent",
        chain: MONAD.id,
        asset: USDC,
        spent: "8250000",
        cap: "10000000",
      },
      "https://usebaret.com",
    );
    expect(m.subject).toBe("pilot agent has spent 82% of its daily limit");
    expect(m.text).toContain("8.25 of the 10 USDC");
    expect(m.text).toContain("https://usebaret.com/account");
  });
});
