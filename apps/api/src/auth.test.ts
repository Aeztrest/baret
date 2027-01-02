import { getChain } from "@baret/chains";
import { TERMS_VERSION } from "@baret/content";
import type { AdapterResult, ChainConfig } from "@baret/core";
import { createEngine } from "@baret/engine";
import { MAX_ACCOUNT_KEYS, MAX_EMAIL_CONFIRMATIONS_PER_HOUR, Store } from "@baret/store";
import { pgliteSql } from "@baret/store/testing";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildApp } from "./app.js";
import { type OAuthProvider, ProviderSignInError } from "./oauth.js";
import type { Mail, Mailer } from "./owner-mail.js";

/** Sign-in (GitHub, Google) and the developer's own keys (ADR-0018, ADR-0019), on a real store. */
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
type Name = "github" | "google";

let store: Store;
let app: FastifyInstance;
let users: Record<string, { subject: string; name: string; email?: string }>;
let providerDown = false;

/** A provider that knows the codes in `users`, keyed "<provider>:<code>". */
const fake = (name: Name): OAuthProvider => ({
  name,
  authorizeUrl: (state, redirectUri) =>
    `https://${name}.example/authorize?state=${state}&redirect_uri=${encodeURIComponent(redirectUri)}`,
  signIn: async (code) => {
    const user = users[`${name}:${code}`];
    if (providerDown || !user) throw new ProviderSignInError("bad code");
    return { email: null, ...user };
  },
});

async function start(
  opts: {
    apiKeys?: string[];
    withStore?: boolean;
    providers?: Name[];
    mailer?: Mailer | null;
  } = {},
) {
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
      providers: (opts.providers ?? ["github", "google"]).map(fake),
      publicUrl: SITE,
      secureCookies: true,
      mailer: opts.mailer ?? null,
    },
  });
  return app;
}

beforeEach(async () => {
  providerDown = false;
  users = {
    "github:c1": { subject: "101", name: "octo", email: "octo@example.com" },
    "github:c2": { subject: "202", name: "other" },
    "google:g1": { subject: "1090", name: "dev@example.com" },
  };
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

/** The state the provider got (from the redirect) and the cookie the browser now holds. */
async function begin(provider: Name) {
  const res = await app.inject({ url: `/v1/auth/${provider}` });
  const state = new URL(res.headers.location as string).searchParams.get("state") as string;
  return { res, state, cookie: `baret_oauth_state=${cookieValue(res, "baret_oauth_state")}` };
}
const finish = (provider: Name, code: string, state: string, cookie: string) =>
  app.inject({
    url: `/v1/auth/${provider}/callback?code=${code}&state=${state}`,
    headers: { cookie },
  });

/** Runs the whole sign-in for the user behind `code`; returns the session cookie. */
async function signInOnly(code: string, provider: Name = "github"): Promise<string> {
  const { state, cookie } = await begin(provider);
  const done = await finish(provider, code, state, cookie);
  expect(done.statusCode).toBe(302);
  expect(done.headers.location).toBe(`${SITE}/account?signedin=${provider}`);
  return `baret_session=${cookieValue(done, "baret_session")}`;
}
/** Signs in and accepts the terms, as a new developer does before making a key. */
async function signIn(code: string, provider: Name = "github"): Promise<string> {
  const session = await signInOnly(code, provider);
  const res = await write("POST", "/v1/account/terms", session, { version: TERMS_VERSION });
  expect(res.statusCode).toBe(200);
  return session;
}
const write = (method: "POST" | "DELETE" | "PUT", url: string, session: string, payload?: object) =>
  app.inject({
    method,
    url,
    headers: { cookie: session, origin: SITE },
    ...(payload ? { payload } : {}),
  });

describe("sign-in", () => {
  it("lists the providers that are set up", async () => {
    await start({ providers: ["google"] });
    expect((await app.inject({ url: "/v1/auth/providers" })).json()).toEqual({
      providers: ["google"],
    });
  });

  it("sends the browser to the provider with a one-time state and the site's callback", async () => {
    await start();
    const { res, state } = await begin("google");
    expect(res.statusCode).toBe(302);
    const url = new URL(res.headers.location as string);
    expect(url.host).toBe("google.example");
    expect(url.searchParams.get("redirect_uri")).toBe(`${SITE}/api/v1/auth/google/callback`);
    const set = setCookies(res).find((c) => c.startsWith("baret_oauth_state="));
    expect(set).toMatch(/HttpOnly/);
    expect(set).toMatch(/SameSite=Lax/);
    expect(set).toMatch(/Secure/);
    expect(cookieValue(res, "baret_oauth_state")).toBe(`google.${state}`);
  });

  it("signs in with GitHub and with Google, as two accounts", async () => {
    await start();
    const gh = await signIn("c1", "github");
    const go = await signIn("g1", "google");
    const a = (await app.inject({ url: "/v1/account", headers: { cookie: gh } })).json();
    const b = (await app.inject({ url: "/v1/account", headers: { cookie: go } })).json();
    expect(a).toMatchObject({ account: { name: "octo" }, keys: [], maxKeys: MAX_ACCOUNT_KEYS });
    expect(b.account.name).toBe("dev@example.com");
  });

  it("does not let one provider's state finish another provider's sign-in", async () => {
    await start();
    const { state, cookie } = await begin("github");
    const res = await finish("google", "g1", state, cookie);
    expect(res.headers.location).toBe(`${SITE}/account?signin=state`);
    expect(cookieValue(res, "baret_session")).toBeUndefined();
  });

  it("refuses a callback whose state does not match, and opens no session", async () => {
    await start();
    const forged = await finish("github", "c1", "forged", "baret_oauth_state=github.real");
    expect(forged.headers.location).toBe(`${SITE}/account?signin=state`);
    expect(cookieValue(forged, "baret_session")).toBeUndefined();
    const noCookie = await app.inject({ url: "/v1/auth/github/callback?code=c1&state=x" });
    expect(noCookie.headers.location).toBe(`${SITE}/account?signin=state`);
  });

  it("says so when the provider fails, and opens no session", async () => {
    await start();
    providerDown = true;
    const { state, cookie } = await begin("github");
    const res = await finish("github", "c1", state, cookie);
    expect(res.headers.location).toBe(`${SITE}/account?signin=provider`);
    expect(cookieValue(res, "baret_session")).toBeUndefined();
  });

  it("refuses an empty JSON body before the route runs (why the site sends none)", async () => {
    await start();
    const session = await signIn("c1");
    const res = await app.inject({
      method: "POST",
      url: "/v1/auth/logout",
      headers: { cookie: session, origin: SITE, "content-type": "application/json" },
    });
    expect(res.statusCode).toBe(400);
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

  it("answers 503 sign_in_unavailable for a provider that is not set up, or with none", async () => {
    await start({ providers: ["github"] });
    expect((await app.inject({ url: "/v1/auth/google" })).json().error.code).toBe(
      "sign_in_unavailable",
    );
    expect((await app.inject({ url: "/v1/auth/gitlab" })).statusCode).toBe(503);
    await app.close();
    await start({ providers: [] });
    expect((await app.inject({ url: "/v1/auth/providers" })).json()).toEqual({ providers: [] });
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

describe("terms (ADR-0037)", () => {
  const account = async (session: string) =>
    (await app.inject({ url: "/v1/account", headers: { cookie: session } })).json();

  it("makes no key before the account accepts the current version", async () => {
    await start();
    const session = await signInOnly("c1");
    expect((await account(session)).terms).toEqual({ version: TERMS_VERSION, acceptedAt: null });
    const early = await write("POST", "/v1/account/keys", session, { label: "a" });
    expect(early.statusCode).toBe(403);
    expect(early.json().error.code).toBe("terms_not_accepted");
    expect((await account(session)).keys).toEqual([]);

    const old = await write("POST", "/v1/account/terms", session, { version: "2020-01-01" });
    expect(old.statusCode).toBe(409);
    expect(old.json().error.code).toBe("terms_changed");
    expect((await write("POST", "/v1/account/terms", session, {})).statusCode).toBe(400);
    expect((await account(session)).terms.acceptedAt).toBeNull();

    const first = await write("POST", "/v1/account/terms", session, { version: TERMS_VERSION });
    expect(first.statusCode).toBe(200);
    const again = await write("POST", "/v1/account/terms", session, { version: TERMS_VERSION });
    expect(again.json()).toEqual(first.json());
    expect((await account(session)).terms).toEqual(first.json());
    expect((await write("POST", "/v1/account/keys", session, { label: "a" })).statusCode).toBe(201);
  });

  it("is one account's own, and only from the site", async () => {
    await start();
    await signIn("c1");
    const other = await signInOnly("c2");
    expect((await account(other)).terms.acceptedAt).toBeNull();
    const res = await app.inject({
      method: "POST",
      url: "/v1/account/terms",
      headers: { cookie: other, origin: "https://evil.example" },
      payload: { version: TERMS_VERSION },
    });
    expect(res.json().error.code).toBe("origin_refused");
    expect((await account(other)).terms.acceptedAt).toBeNull();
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
    expect(list.json().plan).toMatchObject({
      name: "free",
      monthlyChecks: 10_000,
      perMinute: 60,
      usedThisMonth: 0,
    });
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

describe("a policy bound to an account's key (TB.3c)", () => {
  it("binds a template to a key, applies it to the key's checks, and unbinds it", async () => {
    await start();
    const session = await signIn("c1");
    const { key, id } = (
      await write("POST", "/v1/account/keys", session, { label: "agent" })
    ).json();
    const put = await write("PUT", `/v1/account/keys/${id}/policy`, session, {
      chain: "eip155:10143",
      template: "strict",
    });
    expect(put.statusCode).toBe(200);
    expect(put.json().policy.core.maxLossPercent).toBe(10);
    const listed = await app.inject({
      url: `/v1/account/keys/${id}/policies`,
      headers: { cookie: session },
    });
    expect(listed.json().policies.map((p: { chain: string }) => p.chain)).toEqual(["eip155:10143"]);

    const check = await app.inject({
      method: "POST",
      url: "/v1/analyze",
      headers: { "x-api-key": key },
      payload: { chain: "eip155:10143", request: { kind: "call" }, policyTemplate: "permissive" },
    });
    expect(check.json().sources).toContainEqual({ name: "key-policy", status: "ok" });

    const changed = await write("PUT", `/v1/account/keys/${id}/policy`, session, {
      chain: "eip155:10143",
      template: "strict",
      changes: { "core.maxLossPercent": 25, "evm.blockPermit": false },
    });
    expect(changed.json().policy).toMatchObject({
      core: { maxLossPercent: 25, blockUnknownContractExposure: true },
      evm: { blockPermit: false },
    });
    for (const bad of [
      { template: "strict", changes: { "core.maxLossPercent": 900 } },
      { template: "strict", changes: { "core.nope": true } },
      { policy: null, changes: { "evm.blockPermit": false } },
    ]) {
      const res = await write("PUT", `/v1/account/keys/${id}/policy`, session, {
        chain: "eip155:10143",
        ...bad,
      });
      expect(res.statusCode).toBe(400);
    }

    const off = await write("PUT", `/v1/account/keys/${id}/policy`, session, {
      chain: "eip155:10143",
      policy: null,
    });
    expect(off.statusCode).toBe(200);
    const after = await app.inject({
      method: "POST",
      url: "/v1/analyze",
      headers: { "x-api-key": key },
      payload: { chain: "eip155:10143", request: { kind: "call" } },
    });
    expect(after.json().sources).not.toContainEqual({ name: "key-policy", status: "ok" });
  });

  it("refuses another account's key, a bad policy and an unknown chain", async () => {
    await start();
    const owner = await signIn("c1");
    const { id } = (await write("POST", "/v1/account/keys", owner, { label: "agent" })).json();
    const other = await signIn("c2");
    const put = (session: string, payload: object) =>
      write("PUT", `/v1/account/keys/${id}/policy`, session, payload);
    expect((await put(other, { chain: "eip155:10143", template: "strict" })).statusCode).toBe(404);
    expect((await put(owner, { chain: "eip155:10143", policy: { version: 1 } })).statusCode).toBe(
      400,
    );
    expect((await put(owner, { chain: "eip155:10143" })).statusCode).toBe(400);
    expect((await put(owner, { chain: "eip155:999999", template: "strict" })).statusCode).toBe(400);
  });
});

describe("approval address (TB.24g-2)", () => {
  const sent: Mail[] = [];
  const mailer: Mailer = { send: async (m) => void sent.push(m) };
  const tokenOf = (m: Mail | undefined) =>
    (m?.text.match(/#([A-Za-z0-9_-]{43})/) ?? [])[1] as string;
  const confirm = (token: string, origin = SITE) =>
    app.inject({
      method: "POST",
      url: "/v1/account/approval-email/confirm",
      headers: { origin },
      payload: { token },
    });

  it("is set only through the link sent to it, which works once", async () => {
    sent.length = 0;
    await start({ mailer });
    const session = await signIn("c1");
    sent.length = 0; // the welcome
    const asked = await write("PUT", "/v1/account/approval-email", session, {
      email: " Owner@Example.com ",
    });
    expect(asked.statusCode).toBe(202);
    expect(asked.json().email).toBe("owner@example.com");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("owner@example.com");
    expect(sent[0]?.text).toContain(`${SITE}/account/confirm-email#`);
    expect(sent[0]?.text).toContain("octo");

    const account = () => app.inject({ url: "/v1/account", headers: { cookie: session } });
    expect((await account()).json().account.approvalEmail).toBeNull();
    const token = tokenOf(sent[0]);
    expect((await confirm(token, "https://evil.example")).statusCode).toBe(403);
    expect((await confirm(token)).json()).toEqual({ email: "owner@example.com" });
    expect((await confirm(token)).statusCode).toBe(404);
    expect((await account()).json().account.approvalEmail).toBe("owner@example.com");

    expect((await write("DELETE", "/v1/account/approval-email", session)).statusCode).toBe(204);
    expect((await account()).json().account.approvalEmail).toBeNull();
  });

  it("takes back a link whose e-mail was not sent, so it does not count", async () => {
    await start({ mailer: { send: async () => Promise.reject(new Error("refused")) } });
    const session = await signIn("c2");
    for (let i = 0; i < 4; i++) {
      const asked = await write("PUT", "/v1/account/approval-email", session, {
        email: "owner@example.com",
      });
      expect(asked.statusCode).toBe(502);
      expect(asked.json().error.code).toBe("email_not_sent");
    }
  });

  it("refuses a bad address, too many links, other sites and a deployment with no mail", async () => {
    sent.length = 0;
    await start({ mailer });
    const session = await signIn("c1");
    const put = (email: string) => write("PUT", "/v1/account/approval-email", session, { email });
    expect((await put("not an address")).statusCode).toBe(400);
    for (let i = 0; i < MAX_EMAIL_CONFIRMATIONS_PER_HOUR; i++) {
      expect((await put("o@example.com")).statusCode).toBe(202);
    }
    expect((await put("o@example.com")).json().error.code).toBe("too_many_confirmations");
    const foreign = await app.inject({
      method: "PUT",
      url: "/v1/account/approval-email",
      headers: { cookie: session, origin: "https://evil.example" },
      payload: { email: "o@example.com" },
    });
    expect(foreign.statusCode).toBe(403);

    await app.close();
    await start({ mailer: null });
    const s2 = await signIn("c2");
    const off = await write("PUT", "/v1/account/approval-email", s2, { email: "o@example.com" });
    expect(off.json().error.code).toBe("email_unavailable");
  });
});

describe("welcome e-mail", () => {
  it("goes once, to a new account's verified e-mail, and never blocks sign-in", async () => {
    const sent: Mail[] = [];
    await start({ mailer: { send: async (m) => void sent.push(m) } });
    await signIn("c1");
    await signIn("c1");
    await signIn("c2");
    expect(sent.map((m) => [m.to, m.subject])).toEqual([["octo@example.com", "Welcome to Baret"]]);
    expect(sent[0]?.text).toContain(`${SITE}/account`);

    await app.close();
    users["github:c3"] = { subject: "303", name: "third", email: "t@example.com" };
    await start({ mailer: { send: async () => Promise.reject(new Error("mail down")) } });
    await signIn("c3");
  });
});
