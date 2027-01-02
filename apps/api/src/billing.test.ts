import { createHmac } from "node:crypto";
import { getChain } from "@baret/chains";
import { TERMS_VERSION } from "@baret/content";
import type { ChainConfig } from "@baret/core";
import { createEngine } from "@baret/engine";
import { Store } from "@baret/store";
import { pgliteSql } from "@baret/store/testing";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.js";
import { BILLING_WEBHOOK_PATH, type Testers } from "./billing.js";
import { loadConfig } from "./config.js";
import { PaddleClient, PaddleError, verifyPaddle } from "./paddle.js";
import { PADDLE_CATALOG, type PaddleCatalog } from "./paddle-catalog.js";

/** Buying, changing and ending a plan (TP.10): the account routes and Paddle's webhook. */
const SITE = "https://app.baret.example";
const SECRET = "pdl_ntfset_test_secret";
const catalog = PADDLE_CATALOG.sandbox as PaddleCatalog;
const price = (plan: string) => catalog.prices[plan] as string;
const NOW = 1_800_000_000;

let store: Store;
let app: FastifyInstance;
let accountId: string;
let cookie: string;
const paddle = {
  createCheckout: vi.fn(async () => "txn_1"),
  portalUrl: vi.fn(async () => "https://portal.example/x"),
  previewChange: vi.fn(async () => ({
    action: "charge" as const,
    amount: "3000",
    currency: "USD",
  })),
  changePlan: vi.fn(async () => {}),
  keep: vi.fn(async () => {}),
};

const start = async (testers: Testers) => {
  vi.clearAllMocks();
  store = new Store(await pgliteSql());
  await store.migrate();
  accountId = (await store.signIn("github", "1", "octo", null)).id;
  cookie = `baret_session=${await store.createSession(accountId)}`;
  app = await buildApp({
    config: {
      logLevel: "silent",
      // Keys are required, as in production: the webhook must be let through without one.
      apiKeys: ["owner"],
      corsOrigins: [],
      rateLimitPerMinute: 1000,
      proxyTrust: { directHops: null, edgeHops: null, edgeSecret: null },
    },
    engine: createEngine({
      adapters: {},
      chains: [getChain("eip155:10143") as ChainConfig],
      verdictTtlSeconds: 30,
    }),
    health: async () => ({ reachable: true, rightChain: true, simulation: "trace" }),
    store,
    auth: {
      store,
      providers: [{ name: "github", authorizeUrl: () => "", signIn: async () => ({}) as never }],
      publicUrl: SITE,
      secureCookies: true,
      billing: { paddle, environment: "sandbox", catalog, testers },
    },
    billing: { secret: SECRET, catalog, store, testers, now: () => NOW },
  });
};
beforeEach(() => start(null));
afterEach(async () => {
  await app.close();
  await store.close();
});

const post = (path: string, body?: object, headers: Record<string, string> = {}) =>
  app.inject({
    method: "POST",
    url: `/v1/account/billing/${path}`,
    headers: { origin: SITE, cookie, ...headers },
    ...(body ? { payload: body } : {}),
  });
const sign = (raw: string, ts = NOW, secret = SECRET) =>
  `ts=${ts};h1=${createHmac("sha256", secret).update(`${ts}:${raw}`).digest("hex")}`;
const event = (data: object = {}, minute = 0, type = "subscription.updated") => ({
  event_id: `evt_${minute}`,
  event_type: type,
  occurred_at: `2027-01-01T00:${String(minute).padStart(2, "0")}:00.123456Z`,
  data: {
    id: "sub_1",
    status: "active",
    customer_id: "ctm_1",
    next_billed_at: "2027-02-01T00:00:00Z",
    scheduled_change: null,
    items: [{ price: { id: price("builder") }, quantity: 1 }],
    custom_data: { account_id: accountId },
    ...data,
  },
});
const webhook = (body: object, signature?: string) => {
  const raw = JSON.stringify(body);
  return app.inject({
    method: "POST",
    url: BILLING_WEBHOOK_PATH,
    headers: { "content-type": "application/json", "paddle-signature": signature ?? sign(raw) },
    payload: raw,
  });
};
const account = async () => (await app.inject({ url: "/v1/account", headers: { cookie } })).json();
const codeOf = (res: { json: () => { error: { code: string } } }) => res.json().error.code;

describe("buying a plan", () => {
  it("opens a checkout for the signed-in account, after the terms", async () => {
    expect(codeOf(await post("checkout", { plan: "builder" }))).toBe("terms_not_accepted");
    await store.acceptTerms(accountId, TERMS_VERSION);
    const res = await post("checkout", { plan: "builder" });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ transactionId: "txn_1" });
    expect(paddle.createCheckout).toHaveBeenCalledWith(price("builder"), accountId);
    // Opening a checkout is not paying.
    expect((await account()).plan.name).toBe("free");
  });

  it("refuses other sites, signed-out visitors and plans not on sale", async () => {
    await store.acceptTerms(accountId, TERMS_VERSION);
    const body = { plan: "builder" };
    expect((await post("checkout", body, { origin: "https://evil.example" })).statusCode).toBe(403);
    expect((await post("checkout", body, { cookie: "" })).statusCode).toBe(401);
    for (const plan of ["unlimited", "free", "constructor"]) {
      expect((await post("checkout", { plan })).statusCode).toBe(400);
    }
    expect(paddle.createCheckout).not.toHaveBeenCalled();
  });

  it("shows the subscription, and sells no second one", async () => {
    await store.acceptTerms(accountId, TERMS_VERSION);
    expect((await account()).billing).toEqual({
      provider: "paddle",
      environment: "sandbox",
      clientToken: catalog.clientToken,
      plans: ["starter", "builder", "growth", "scale"],
      subscription: null,
    });
    expect((await webhook(event())).json()).toEqual({ status: "applied" });
    const now = await account();
    expect(now.plan).toMatchObject({ name: "builder", monthlyChecks: 60_000, perMinute: 120 });
    expect(now.billing.subscription).toEqual({
      plan: "builder",
      status: "active",
      renewsAt: "2027-02-01T00:00:00.000Z",
      endsAt: null,
    });
    expect(codeOf(await post("checkout", { plan: "growth" }))).toBe("already_subscribed");
  });

  it("says so when Paddle does not answer", async () => {
    await store.acceptTerms(accountId, TERMS_VERSION);
    paddle.createCheckout.mockRejectedValueOnce(new PaddleError("down"));
    const res = await post("checkout", { plan: "builder" });
    expect([res.statusCode, codeOf(res)]).toEqual([502, "billing_unavailable"]);
  });
});

describe("changing a plan", () => {
  it("previews the amount, then changes it; only the webhook moves the plan", async () => {
    expect((await post("preview", { plan: "growth" })).statusCode).toBe(404);
    await webhook(event());
    expect((await post("preview", { plan: "growth" })).json()).toEqual({
      change: { action: "charge", amount: "3000", currency: "USD" },
    });
    expect(paddle.changePlan).not.toHaveBeenCalled();
    expect((await post("change", { plan: "growth" })).statusCode).toBe(202);
    expect(paddle.changePlan).toHaveBeenCalledWith("sub_1", price("growth"));
    expect((await account()).plan.name).toBe("builder");
    expect(codeOf(await post("change", { plan: "builder" }))).toBe("already_subscribed");
  });

  it("names a declined card", async () => {
    await webhook(event());
    paddle.changePlan.mockRejectedValueOnce(new PaddleError("no", "subscription_payment_declined"));
    const res = await post("change", { plan: "growth" });
    expect([res.statusCode, codeOf(res)]).toEqual([402, "payment_declined"]);
  });

  it("does not change an unpaid or a cancelled plan, and can keep a cancelled one", async () => {
    await webhook(event({ status: "past_due" }));
    expect(codeOf(await post("change", { plan: "growth" }))).toBe("payment_due");
    expect((await post("keep")).statusCode).toBe(404);
    const end = { action: "cancel", effective_at: "2027-02-01T00:00:00Z", resume_at: null };
    await webhook(event({ scheduled_change: end }, 1));
    expect((await account()).billing.subscription.endsAt).toBe("2027-02-01T00:00:00.000Z");
    expect(codeOf(await post("change", { plan: "growth" }))).toBe("subscription_ending");
    expect((await post("keep")).statusCode).toBe(202);
    expect(paddle.keep).toHaveBeenCalledWith("sub_1");
  });

  it("links to the portal of the account's own customer only", async () => {
    expect((await post("portal")).statusCode).toBe(404);
    await webhook(event());
    expect((await post("portal")).json()).toEqual({ url: "https://portal.example/x" });
    expect(paddle.portalUrl).toHaveBeenCalledWith("ctm_1");
  });
});

describe("Paddle's webhook", () => {
  it("applies nothing without a valid, recent signature", async () => {
    const raw = JSON.stringify(event());
    for (const bad of [
      "",
      "ts=1;h1=00",
      sign(raw, NOW - 301),
      sign(raw, NOW, "another secret"),
      sign(`${raw} `),
    ]) {
      expect((await webhook(event(), bad)).statusCode).toBe(401);
    }
    expect((await account()).plan.name).toBe("free");
    expect(
      verifyPaddle(
        SECRET,
        `ts=${NOW};h1=${"0".repeat(64)};${sign(raw).split(";")[1]}`,
        Buffer.from(raw),
        NOW,
      ),
    ).toBe(true);
  });

  it("ends the plan when the subscription ends, whatever arrives late", async () => {
    await webhook(event({}, 1));
    await webhook(event({ status: "canceled", next_billed_at: null }, 5, "subscription.canceled"));
    expect((await webhook(event({}, 2))).json()).toEqual({ status: "stale" });
    expect((await account()).plan.name).toBe("free");
  });

  it("answers an error to what it cannot apply, so Paddle sends it again", async () => {
    const odd = [
      event({ items: [{ price: { id: "pri_other" } }] }),
      event({ custom_data: null }),
      event({ custom_data: { account_id: "00000000-0000-4000-8000-000000000000" } }),
      event({ status: "new_status" }),
    ];
    for (const e of odd) expect((await webhook(e)).statusCode).toBe(422);
    expect((await webhook({ event_type: "transaction.paid" })).json()).toEqual({
      status: "ignored",
    });
  });
});

describe("a sandbox in production (ADR-0041)", () => {
  const restart = async (testers: Testers) => {
    await app.close();
    await store.close();
    await start(testers);
    await store.acceptTerms(accountId, TERMS_VERSION);
  };

  it("sells to a tester", async () => {
    await restart(["github:1"]);
    expect((await account()).billing.environment).toBe("sandbox");
    expect((await post("checkout", { plan: "builder" })).statusCode).toBe(201);
    await webhook(event());
    expect((await account()).plan.name).toBe("builder");
  });

  it("sells nothing to anyone else, not even through a checkout they opened themselves", async () => {
    await restart(["github:2"]);
    expect((await account()).billing).toBeNull();
    for (const step of ["checkout", "preview", "change", "keep", "portal"]) {
      expect((await post(step, { plan: "builder" })).statusCode).toBe(404);
    }
    expect(paddle.createCheckout).not.toHaveBeenCalled();
    expect((await webhook(event())).json()).toEqual({ status: "ignored" });
    expect((await account()).plan.name).toBe("free");
  });

  it("does not start without named testers, nor a live key with them", () => {
    const env = {
      BARET_ENV: "production",
      BARET_API_KEYS: "k".repeat(40),
      DATABASE_URL: "postgres://u:p@localhost/x",
      PADDLE_WEBHOOK_SECRET: SECRET,
    };
    const sandbox = { ...env, PADDLE_API_KEY: "pdl_sdbx_apikey_x" };
    const live = { ...env, PADDLE_API_KEY: "pdl_live_apikey_x" };
    expect(() => loadConfig(sandbox)).toThrow("PADDLE_TESTERS");
    expect(() => loadConfig({ ...sandbox, PADDLE_TESTERS: "octo" })).toThrow("PADDLE_TESTERS");
    expect(loadConfig({ ...sandbox, PADDLE_TESTERS: "github:1" }).paddle?.testers).toEqual([
      "github:1",
    ]);
    expect(loadConfig(live).paddle).toMatchObject({ environment: "live", testers: null });
    expect(() => loadConfig({ ...live, PADDLE_TESTERS: "github:1" })).toThrow("PADDLE_TESTERS");
    expect(() => loadConfig({ ...live, BARET_ENV: "staging" })).toThrow("only production");
  });
});

describe("the Paddle client", () => {
  const client = (status: number, body: unknown) => {
    const calls: [string, RequestInit][] = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      calls.push([url, init]);
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
    return {
      calls,
      paddle: new PaddleClient({ apiKey: "k", environment: "sandbox" }, 1000, fetcher),
    };
  };

  it("sends the account with the checkout, to the sandbox", async () => {
    const { calls, paddle: p } = client(201, { data: { id: "txn_9" } });
    expect(await p.createCheckout("pri_1", "acc")).toBe("txn_9");
    expect(calls[0]?.[0]).toBe("https://sandbox-api.paddle.com/transactions");
    expect(JSON.parse(calls[0]?.[1].body as string)).toEqual({
      items: [{ price_id: "pri_1", quantity: 1 }],
      custom_data: { account_id: "acc" },
    });
  });

  it("reads a credit, a refusal's code and an answer of another shape", async () => {
    const result = { action: "credit", amount: "-1200", currency_code: "USD" };
    expect(
      await client(200, { data: { update_summary: { result } } }).paddle.previewChange("s", "p"),
    ).toEqual({ action: "credit", amount: "1200", currency: "USD" });
    await expect(
      client(400, { error: { code: "payment_declined" } }).paddle.changePlan("s", "p"),
    ).rejects.toMatchObject({ code: "payment_declined" });
    await expect(client(200, { ok: true }).paddle.keep("s")).rejects.toThrow("unknown shape");
  });
});
