import { getChain, policyContext } from "@baret/chains";
import { type AdapterResult, type ChainConfig, createPolicy } from "@baret/core";
import { createEngine } from "@baret/engine";
import { Store } from "@baret/store";
import { pgliteSql } from "@baret/store/testing";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildApp } from "./app.js";
import { budgetsOf } from "./dashboard.js";

/** The dashboard's routes (TF.25) against a real store, with an agent that really pays. */
const SITE = "https://app.usebaret.example";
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

let store: Store;
let app: FastifyInstance;
interface Person {
  account: string;
  cookie: string;
  id: string;
  key: string;
}
let ann: Person;
let bob: Person;

const person = async (subject: string): Promise<Person> => {
  const a = await store.signIn("github", subject, subject);
  const { key, row } = await store.createAccountKey(a.id, `${subject}'s agent`);
  return {
    account: a.id,
    cookie: `baret_session=${await store.createSession(a.id)}`,
    id: row.id,
    key,
  };
};

beforeEach(async () => {
  store = new Store(await pgliteSql());
  await store.migrate();
  ann = await person("ann");
  bob = await person("bob");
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
    checkLog: true,
    approvals: { store, notifier: { notify: async () => {} } },
    auth: {
      store,
      providers: [
        {
          name: "github",
          authorizeUrl: () => "https://github.example",
          signIn: async () => ({ subject: "x", name: "x", email: null }),
        },
      ],
      publicUrl: SITE,
      secureCookies: true,
    },
  });
  const policy = createPolicy("balanced", policyContext(MONAD));
  policy.core.x402.caps = policy.core.x402.caps.map((c) => ({ ...c, approveAbove: "1000000" }));
  await store.setKeyPolicy(ann.id, MONAD.id, policy);
});
afterEach(async () => {
  await app.close();
  await store.close();
});

const payment = (amount: string, approval?: string) => ({
  origin: "https://shop.example/report",
  requirements: {
    scheme: "exact",
    network: MONAD.id,
    payTo: "0x21a31Ee1afC51d94C2eFcCAa2092aD1028285549",
    asset: USDC,
    amount,
  },
  ...(approval ? { approval } : {}),
});
let nonce = 0;
const analyze = (p: Person, amount: string, approval?: string) =>
  app.inject({
    method: "POST",
    url: "/v1/analyze",
    headers: { "x-api-key": p.key },
    payload: {
      chain: MONAD.id,
      request: { kind: "call", n: nonce++ },
      policyTemplate: "balanced",
      payment: payment(amount, approval),
    },
  });
const read = (p: Person, path: string) =>
  app.inject({ url: `/v1/account/${path}`, headers: { cookie: p.cookie } });
const decide = (p: Person, id: string, decision: string, origin = SITE) =>
  app.inject({
    method: "POST",
    url: `/v1/account/approvals/${id}`,
    headers: { cookie: p.cookie, origin },
    payload: { decision },
  });
const ask = async (p: Person, amount: string): Promise<string> =>
  (
    await app.inject({
      method: "POST",
      url: "/v1/approvals",
      headers: { "x-api-key": p.key },
      payload: { payment: payment(amount) },
    })
  ).json().id;

describe("live checks (ADR-0040)", () => {
  it("shows an allowed, a blocked and a refused check, newest first", async () => {
    await analyze(ann, "400000");
    await analyze(ann, "2000000");
    await app.inject({
      method: "POST",
      url: "/v1/analyze",
      headers: { "x-api-key": ann.key },
      payload: { chain: "eip155:999999", request: { kind: "call" } },
    });
    const res = await read(ann, "checks");
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    const { checks, more, next } = res.json();
    expect([more, next]).toEqual([false, null]);
    expect(checks).toHaveLength(3);
    expect(checks[0]).toMatchObject({ status: 400, error: "chain_unsupported", decision: null });
    expect(checks[1]).toMatchObject({
      keyId: ann.id,
      label: "ann's agent",
      decision: "blocked",
      origin: "https://shop.example/report",
      payment: { asset: USDC, amount: "2000000" },
    });
    expect(checks[1].findings).toContainEqual(
      expect.objectContaining({ code: "X402_APPROVAL_REQUIRED", blocking: true }),
    );
    expect(checks[2].decision).not.toBe("blocked");

    await analyze(ann, "300000");
    const newer = (await read(ann, `checks?after=${checks[0].id}`)).json();
    expect(newer.checks.map((c: { payment: { amount: string } }) => c.payment.amount)).toEqual([
      "300000",
    ]);
    const page = (await read(ann, "checks?limit=2")).json();
    expect(page).toMatchObject({ more: true, next: page.checks[1].id });
  });

  it("is one account's own, and refuses a bad query", async () => {
    await analyze(ann, "400000");
    expect((await read(bob, "checks")).json().checks).toEqual([]);
    expect((await read(bob, `checks?key=${ann.id}`)).json().checks).toEqual([]);
    expect((await app.inject({ url: "/v1/account/checks" })).statusCode).toBe(401);
    for (const q of ["after=x", "before=-1", "limit=101", "key=1"]) {
      expect((await read(ann, `checks?${q}`)).statusCode, q).toBe(400);
    }
  });

  it("has a limit of its own, so watching does not use up the account's other reads", async () => {
    for (let i = 0; i < 240; i++) await app.inject({ url: "/v1/account/checks" });
    expect((await read(ann, "checks")).statusCode).toBe(429);
    expect((await read(ann, "overview")).statusCode).toBe(200);
  });
});

describe("overview", () => {
  it("shows what an agent spent beside its limits, and how its checks ended", async () => {
    expect((await analyze(ann, "400000")).json().decision).not.toBe("blocked");
    expect((await analyze(ann, "2000000")).json().decision).toBe("blocked");
    const res = await read(ann, "overview");
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    const body = res.json();
    expect(body.agents).toHaveLength(1);
    // The blocked payment is counted as a check and never as spending.
    expect(body.agents[0]).toMatchObject({
      keyId: ann.id,
      checksToday: 2,
      blocked30d: 1,
      rules: [{ chain: MONAD.id, readable: true }],
      budgets: [
        {
          chain: MONAD.id,
          asset: USDC,
          hour: "400000",
          day: "400000",
          payments30d: 1,
          perDay: "100000000",
          approveAbove: "1000000",
        },
      ],
    });
    expect(body.agents[0].lastCheckAt).toMatch(/^\d{4}-/);
    expect(body.latestPayment).not.toBeNull();
  });

  it("needs a session, and shows one account nothing of another", async () => {
    await analyze(ann, "400000");
    for (const path of ["overview", "spending", "payments"]) {
      expect((await app.inject({ url: `/v1/account/${path}` })).statusCode).toBe(401);
    }
    const body = (await read(bob, "overview")).json();
    expect(body.agents).toMatchObject([{ keyId: bob.id, budgets: [], checksToday: 0 }]);
    expect(body.latestPayment).toBeNull();
    expect((await read(bob, `payments?key=${ann.id}`)).json().payments).toEqual([]);
    expect((await read(bob, "spending")).json().spending).toEqual([]);
  });

  it("says a policy cannot be read instead of showing no limits", () => {
    expect(budgetsOf([], [{ chain: MONAD.id, policy: { core: 1 } }])).toEqual({
      budgets: [],
      rules: [{ chain: MONAD.id, readable: false }],
    });
  });
});

describe("payments and spending", () => {
  it("lists what Baret allowed and refuses a bad query", async () => {
    await analyze(ann, "400000");
    expect((await read(ann, "payments")).json()).toMatchObject({
      payments: [{ keyId: ann.id, amount: "400000", origin: "https://shop.example" }],
      next: null,
    });
    expect((await read(ann, "spending?days=7")).json()).toMatchObject({
      days: 7,
      spending: [{ keyId: ann.id, amount: "400000", payments: 1 }],
    });
    for (const bad of [
      "payments?limit=0",
      "payments?key=x",
      "payments?before=1e3",
      "spending?days=400",
    ]) {
      expect((await read(ann, bad)).statusCode, bad).toBe(400);
    }
  });
});

describe("approvals from the dashboard (ADR-0035)", () => {
  it("lets the agent pay once after the owner's yes", async () => {
    const id = await ask(ann, "2000000");
    expect((await read(ann, "overview")).json().approvals).toMatchObject([
      { id, keyId: ann.id, status: "pending", terms: { amount: "2000000" } },
    ]);
    expect((await decide(ann, id, "approve")).json()).toMatchObject({ status: "approved" });
    expect((await analyze(ann, "2000000", id)).json().decision).not.toBe("blocked");
    expect((await analyze(ann, "2000000", id)).json().decision).toBe("blocked");
    const again = await decide(ann, id, "reject");
    expect([again.statusCode, again.json().error.code]).toEqual([409, "approval_closed"]);
  });

  it("takes no decision from another account, another site, or the agent's key", async () => {
    const id = await ask(ann, "2000000");
    expect((await decide(bob, id, "approve")).statusCode).toBe(404);
    expect((await decide(ann, id, "approve", "https://evil.example")).statusCode).toBe(403);
    const agent = await app.inject({
      method: "POST",
      url: `/v1/account/approvals/${id}`,
      headers: { "x-api-key": ann.key, origin: SITE },
      payload: { decision: "approve" },
    });
    expect(agent.statusCode).toBe(401);
    expect((await decide(ann, id, "maybe")).statusCode).toBe(400);
    expect((await decide(ann, "nope", "approve")).statusCode).toBe(404);
    expect((await read(ann, "overview")).json().approvals[0].status).toBe("pending");
  });
});
