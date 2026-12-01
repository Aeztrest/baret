import { getChain } from "@baret/chains";
import type { AdapterResult, ChainConfig } from "@baret/core";
import { createEngine } from "@baret/engine";
import { MAX_ACCOUNT_KEYS, Store } from "@baret/store";
import { pgliteSql } from "@baret/store/testing";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildApp } from "./app.js";
import { type GithubOAuth, GithubSignInError } from "./github.js";

/** GitHub sign-in and the developer's own keys (TP.9, ADR-0018), on a real store. */
const SITE = "https://usebaret.example";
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

let store: Store;
let app: FastifyInstance;
let users: Record<string, { id: number; login: string }>;
let githubDown = false;

const github: GithubOAuth = {
  exchangeCode: async (code) => {
    if (githubDown || !users[code]) throw new GithubSignInError("bad code");
    return `token-${code}`;
  },
  user: async (token) => users[token.replace("token-", "")] as { id: number; login: string },
};

async function start(opts: { apiKeys?: string[]; withStore?: boolean; withGithub?: boolean } = {}) {
  app = await buildApp({
    config: {
      logLevel: "silent",
      apiKeys: opts.apiKeys ?? [],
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
    auth: {
      store: opts.withStore === false ? null : store,
      github:
        opts.withGithub === false ? null : { oauth: github, clientId: "client-1", publicUrl: SITE },
      secureCookies: true,
    },
  });
  return app;
}

beforeEach(async () => {
  githubDown = false;
  users = { c1: { id: 101, login: "octo" }, c2: { id: 202, login: "other" } };
  store = new Store(await pgliteSql());
  await store.migrate();
});
afterEach(async () => {
  await app?.close();
  await store.close();
});

const setCookies = (res: LightMyRequestResponse): string[] => {
  const v = res.headers["set-cookie"];
  return Array.isArray(v) ? v : v ? [v] : [];
};
const cookieValue = (res: LightMyRequestResponse, name: string) =>
  setCookies(res)
    .find((c) => c.startsWith(`${name}=`))
    ?.split(";")[0]
    ?.slice(name.length + 1);

/** Runs the whole sign-in for the GitHub user behind `code`; returns the session cookie. */
async function signIn(code: string): Promise<string> {
  const begin = await app.inject({ url: "/v1/auth/github" });
  const state = cookieValue(begin, "baret_oauth_state") as string;
  const done = await app.inject({
    url: `/v1/auth/github/callback?code=${code}&state=${state}`,
    headers: { cookie: `baret_oauth_state=${state}` },
  });
  expect(done.statusCode).toBe(302);
  expect(done.headers.location).toBe(`${SITE}/account`);
  return `baret_session=${cookieValue(done, "baret_session")}`;
}
const write = (method: "POST" | "DELETE", url: string, session: string, payload?: object) =>
  app.inject({
    method,
    url,
    headers: { cookie: session, origin: SITE },
    ...(payload ? { payload } : {}),
  });

describe("sign-in", () => {
  it("sends the browser to GitHub with a one-time state and the site's callback", async () => {
    const res = await (await start()).inject({ url: "/v1/auth/github" });
    expect(res.statusCode).toBe(302);
    const url = new URL(res.headers.location as string);
    expect(url.origin + url.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(url.searchParams.get("client_id")).toBe("client-1");
    expect(url.searchParams.get("redirect_uri")).toBe(`${SITE}/api/v1/auth/github/callback`);
    expect(url.searchParams.get("scope")).toBeNull();
    const state = setCookies(res).find((c) => c.startsWith("baret_oauth_state="));
    expect(state).toMatch(/HttpOnly/);
    expect(state).toMatch(/SameSite=Lax/);
    expect(state).toMatch(/Secure/);
    expect(url.searchParams.get("state")).toBe(cookieValue(res, "baret_oauth_state"));
  });

  it("signs in, then shows the account", async () => {
    await start();
    const session = await signIn("c1");
    const me = await app.inject({ url: "/v1/account", headers: { cookie: session } });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({
      account: { login: "octo" },
      keys: [],
      maxKeys: MAX_ACCOUNT_KEYS,
    });
  });

  it("refuses a callback whose state does not match, and opens no session", async () => {
    await start();
    const res = await app.inject({
      url: "/v1/auth/github/callback?code=c1&state=forged",
      headers: { cookie: "baret_oauth_state=real" },
    });
    expect(res.headers.location).toBe(`${SITE}/account?signin=state`);
    expect(cookieValue(res, "baret_session")).toBeUndefined();
    const noCookie = await app.inject({ url: "/v1/auth/github/callback?code=c1&state=x" });
    expect(noCookie.headers.location).toBe(`${SITE}/account?signin=state`);
  });

  it("says so when GitHub fails, and opens no session", async () => {
    await start();
    githubDown = true;
    const begin = await app.inject({ url: "/v1/auth/github" });
    const state = cookieValue(begin, "baret_oauth_state") as string;
    const res = await app.inject({
      url: `/v1/auth/github/callback?code=c1&state=${state}`,
      headers: { cookie: `baret_oauth_state=${state}` },
    });
    expect(res.headers.location).toBe(`${SITE}/account?signin=github`);
    expect(cookieValue(res, "baret_session")).toBeUndefined();
  });

  it("signs out", async () => {
    await start();
    const session = await signIn("c1");
    const out = await write("POST", "/v1/auth/logout", session);
    expect(out.statusCode).toBe(204);
    expect(setCookies(out)[0]).toMatch(/Max-Age=0/);
    expect(
      (await app.inject({ url: "/v1/account", headers: { cookie: session } })).statusCode,
    ).toBe(401);
  });

  it("answers 503 sign_in_unavailable on every route while GitHub is not set up", async () => {
    await start({ withGithub: false });
    for (const res of [
      await app.inject({ url: "/v1/account" }),
      await app.inject({ url: "/v1/auth/github" }),
      await app.inject({ url: "/v1/auth/github/callback?code=c1&state=x" }),
      await app.inject({ method: "POST", url: "/v1/auth/logout", headers: { origin: SITE } }),
      await app.inject({
        method: "POST",
        url: "/v1/account/keys",
        headers: { origin: SITE },
        payload: { label: "a" },
      }),
    ]) {
      expect(res.statusCode).toBe(503);
      expect(res.json().error.code).toBe("sign_in_unavailable");
    }
  });

  it("answers 401 without a session and 503 without a store", async () => {
    await start();
    expect((await app.inject({ url: "/v1/account" })).json().error.code).toBe("signed_out");
    await app.close();
    await start({ withStore: false });
    expect(
      (await app.inject({ url: "/v1/account", headers: { cookie: "baret_session=x" } })).statusCode,
    ).toBe(503);
  });
});

describe("an account's own keys", () => {
  it("creates a Free key that works on the API at once, and shows it once", async () => {
    await start();
    const session = await signIn("c1");
    const made = await write("POST", "/v1/account/keys", session, { label: "my app" });
    expect(made.statusCode).toBe(201);
    const { key, id } = made.json();
    expect(key).toMatch(/^bk_[A-Za-z0-9_-]{43}$/);
    expect(made.json()).toMatchObject({ label: "my app", plan: "free", revokedAt: null });
    const usage = await app.inject({ url: "/v1/usage", headers: { "x-api-key": key } });
    expect(usage.json().plan).toMatchObject({ name: "free", monthlyChecks: 10_000 });
    const list = await app.inject({ url: "/v1/account", headers: { cookie: session } });
    expect(list.json().keys).toEqual([expect.objectContaining({ id, label: "my app" })]);
    expect(list.body).not.toContain(key);
  });

  it("refuses changes that do not come from the site", async () => {
    await start();
    const session = await signIn("c1");
    for (const origin of [undefined, "https://evil.example"]) {
      const res = await app.inject({
        method: "POST",
        url: "/v1/account/keys",
        headers: { cookie: session, ...(origin ? { origin } : {}) },
        payload: { label: "x" },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe("origin_refused");
    }
  });

  it("stops at the key limit and checks the label", async () => {
    await start();
    const session = await signIn("c1");
    expect((await write("POST", "/v1/account/keys", session, { label: " " })).statusCode).toBe(400);
    for (let i = 0; i < MAX_ACCOUNT_KEYS; i++) {
      expect(
        (await write("POST", "/v1/account/keys", session, { label: `k${i}` })).statusCode,
      ).toBe(201);
    }
    const over = await write("POST", "/v1/account/keys", session, { label: "one more" });
    expect(over.statusCode).toBe(409);
    expect(over.json().error.code).toBe("key_limit");
  });

  it("revokes and reads only its own keys", async () => {
    await start();
    const mine = await signIn("c1");
    const theirs = await signIn("c2");
    const { id, key } = (await write("POST", "/v1/account/keys", mine, { label: "a" })).json();
    expect((await write("DELETE", `/v1/account/keys/${id}`, theirs)).statusCode).toBe(404);
    expect(
      (await app.inject({ url: `/v1/account/keys/${id}/usage`, headers: { cookie: theirs } }))
        .statusCode,
    ).toBe(404);
    const usage = await app.inject({
      url: `/v1/account/keys/${id}/usage`,
      headers: { cookie: mine },
    });
    expect(usage.json()).toMatchObject({ days: 30, total: 0, usedThisMonth: 0 });
    const revoked = await write("DELETE", `/v1/account/keys/${id}`, mine);
    expect(revoked.json().revokedAt).not.toBeNull();
    expect((await app.inject({ url: "/v1/usage", headers: { "x-api-key": key } })).statusCode).toBe(
      401,
    );
  });

  it("needs no API key on the account routes when keys are required", async () => {
    await start({ apiKeys: ["owner"] });
    const session = await signIn("c1");
    expect(
      (await app.inject({ url: "/v1/account", headers: { cookie: session } })).statusCode,
    ).toBe(200);
    expect((await app.inject({ url: "/v1/chains" })).statusCode).toBe(401);
  });
});
