import { getChain, policyContext } from "@baret/chains";
import { type AdapterResult, type ChainConfig, createPolicy } from "@baret/core";
import { createEngine } from "@baret/engine";
import { Store } from "@baret/store";
import { pgliteSql } from "@baret/store/testing";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildApp } from "./app.js";
import type { ApprovalDeps, ApprovalNotice } from "./approvals.js";

/** Owner approval of x402 payments above a threshold (TB.24g), against a real store. */
const MONAD = getChain("eip155:10143") as ChainConfig;
const USDC = MONAD.usdc?.id as string;
const PAYEE = "0x00000000000000000000000000000000000000B2";
const clean: AdapterResult = {
  drafts: [],
  estimatedChanges: [],
  allowances: [],
  sources: [{ name: "rpc", status: "ok" }],
  pinnedAt: { kind: "block", value: "1" },
  simulation: "trace",
  confidence: "high",
};

let store: Store;
let app: FastifyInstance;
let key: string;
let notices: ApprovalNotice[];
let approvals: ApprovalDeps;

beforeEach(async () => {
  store = new Store(await pgliteSql());
  await store.migrate();
  key = (await store.createApiKey("pilot agent")).key;
  notices = [];
  approvals = {
    store,
    notifier: { notify: async (n) => void notices.push(n) },
  };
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
          analyze: async () => clean,
          health: async () => ({ reachable: true, rightChain: true, simulation: "trace" }),
        },
      },
      chains: [MONAD],
      verdictTtlSeconds: 30,
    }),
    health: async () => ({ reachable: true, rightChain: true, simulation: "trace" }),
    store,
    approvals,
  });
});
afterEach(async () => {
  await app.close();
  await store.close();
});

const policy = () => {
  const p = createPolicy("balanced", policyContext(MONAD));
  p.core.x402.caps = p.core.x402.caps.map((c) => ({ ...c, approveAbove: "1000000" }));
  return p;
};
const payment = (amount = "2000000", approval?: string) => ({
  origin: "https://shop.example/report",
  requirements: { scheme: "exact", network: "eip155:10143", payTo: PAYEE, asset: USDC, amount },
  ...(approval ? { approval } : {}),
});
let nonce = 0;
const analyze = (p: object, k = key) =>
  app.inject({
    method: "POST",
    url: "/v1/analyze",
    headers: { "x-api-key": k },
    // A new request each time: one payment each.
    payload: {
      chain: "eip155:10143",
      request: { kind: "call", n: nonce++ },
      policy: policy(),
      payment: p,
    },
  });
const codes = (r: { json(): { findings: { code: string }[] } }) =>
  r.json().findings.map((f) => f.code);
const ask = (k = key, p: object = payment()) =>
  app.inject({
    method: "POST",
    url: "/v1/approvals",
    headers: { "x-api-key": k },
    payload: { payment: p },
  });
const owner = (path: "view" | "decide", payload: object) =>
  app.inject({ method: "POST", url: `/v1/approvals/owner/${path}`, payload });

describe("owner approval of x402 payments (TB.24g)", () => {
  it("blocks a payment above the threshold and lets one below it through", async () => {
    const above = await analyze(payment());
    expect(above.json().decision).toBe("blocked");
    expect(codes(above)).toContain("X402_APPROVAL_REQUIRED");
    expect(
      above.json().findings.find((f: { code: string }) => f.code === "X402_APPROVAL_REQUIRED")
        .values,
    ).toEqual({
      origin: "https://shop.example",
      actual: "2",
      cap: "1",
      asset: "USDC",
    });
    expect(codes(await analyze(payment("1000000")))).not.toContain("X402_APPROVAL_REQUIRED");
  });

  it("clears exactly the approved terms, once, after the owner says yes through the link", async () => {
    const opened = await ask();
    expect(opened.statusCode).toBe(201);
    const { id } = opened.json();
    expect(opened.json()).toMatchObject({
      status: "pending",
      terms: { amount: "2000000", origin: "https://shop.example" },
    });
    // The agent's answer never carries the owner's token.
    expect(JSON.stringify(opened.json())).not.toContain(notices[0]?.token);
    expect(notices).toHaveLength(1);

    // Not decided yet: still blocked.
    expect(codes(await analyze(payment("2000000", id)))).toContain("X402_APPROVAL_REQUIRED");

    const token = notices[0]?.token as string;
    expect((await owner("view", { token })).json()).toMatchObject({ id, status: "pending" });
    expect((await owner("decide", { token, decision: "approve" })).json().status).toBe("approved");
    expect((await owner("decide", { token, decision: "reject" })).statusCode).toBe(409);

    // Other terms with this approval: still blocked.
    expect(codes(await analyze(payment("3000000", id)))).toContain("X402_APPROVAL_REQUIRED");

    const paid = await analyze(payment("2000000", id));
    expect(paid.json().decision).not.toBe("blocked");
    expect(codes(paid)).not.toContain("X402_APPROVAL_REQUIRED");
    expect(paid.json().sources).toContainEqual({ name: "owner-approval", status: "ok" });
    const status = await app.inject({
      method: "GET",
      url: `/v1/approvals/${id}`,
      headers: { "x-api-key": key },
    });
    expect(status.json().status).toBe("used");

    // Used: the next payment needs a new approval.
    expect(codes(await analyze(payment("2000000", id)))).toContain("X402_APPROVAL_REQUIRED");
  });

  it("keeps a rejected payment blocked", async () => {
    const { id } = (await ask()).json();
    await owner("decide", { token: notices[0]?.token, decision: "reject" });
    expect(codes(await analyze(payment("2000000", id)))).toContain("X402_APPROVAL_REQUIRED");
  });

  it("answers 503 with no channel to the owner, and approvals belong to a managed key", async () => {
    approvals.notifier = null;
    expect((await ask()).json().error.code).toBe("approval_unavailable");
    expect((await ask("owner")).statusCode).toBe(403);
  });

  it("leaves nothing waiting when the owner could not be told", async () => {
    let token = "";
    approvals.notifier = {
      notify: async (n) => {
        token = n.token;
        throw new Error("mail is down");
      },
    };
    expect((await ask()).json().error.code).toBe("approval_unavailable");
    expect((await owner("view", { token })).statusCode).toBe(404);
  });

  it("shows a key only its own approvals, and the owner routes only to a valid token", async () => {
    approvals.notifier = { notify: async (n) => void notices.push(n) };
    const { id } = (await ask()).json();
    const other = (await store.createApiKey("another agent")).key;
    const get = (k: string) =>
      app.inject({ method: "GET", url: `/v1/approvals/${id}`, headers: { "x-api-key": k } });
    expect((await get(key)).json().status).toBe("pending");
    expect((await get(other)).statusCode).toBe(404);
    expect((await owner("view", { token: "x".repeat(43) })).statusCode).toBe(404);
    expect((await owner("decide", { token: "short", decision: "approve" })).statusCode).toBe(404);
  });
});
