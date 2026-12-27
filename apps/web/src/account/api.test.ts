import { afterEach, describe, expect, it, vi } from "vitest";
import { createKey, keyUsage, loadAccount, loadPolicies, revokeKey, signOut } from "./api.js";

/** The /account client reads every answer with a schema; anything else is an error. */
const answer = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));
afterEach(() => vi.unstubAllGlobals());

const KEY = `bk_${"a".repeat(43)}`;
const row = {
  id: "0b6b9a4e-0000-4000-8000-000000000001",
  prefix: "bk_aaaaaaa",
  label: "app",
  plan: "free",
  createdAt: "2026-12-01T00:00:00.000Z",
  revokedAt: null,
};

describe("loadAccount", () => {
  it("tells signed in, signed out, not set up and broken apart", async () => {
    vi.stubGlobal(
      "fetch",
      answer(200, { account: { name: "octo", createdAt: "x" }, keys: [row], maxKeys: 5 }),
    );
    expect(await loadAccount()).toMatchObject({
      kind: "signedIn",
      account: { account: { name: "octo" } },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/auth/providers")
          ? new Response(JSON.stringify({ providers: ["google", "gitlab", "github"] }))
          : new Response(JSON.stringify({ error: { code: "signed_out" } }), { status: 401 }),
      ),
    );
    // Known providers only, in a fixed order.
    expect(await loadAccount()).toEqual({ kind: "signedOut", providers: ["github", "google"] });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/auth/providers")
          ? new Response(JSON.stringify({ providers: [] }))
          : new Response("{}", { status: 401 }),
      ),
    );
    expect(await loadAccount()).toEqual({ kind: "unavailable" });
    vi.stubGlobal("fetch", answer(503, { error: { code: "sign_in_unavailable" } }));
    expect(await loadAccount()).toEqual({ kind: "unavailable" });
    vi.stubGlobal("fetch", answer(503, { error: { code: "store_unavailable" } }));
    expect(await loadAccount()).toEqual({ kind: "error" });
    vi.stubGlobal("fetch", answer(200, { account: {} }));
    expect(await loadAccount()).toEqual({ kind: "error" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new Error("offline"))),
    );
    expect(await loadAccount()).toEqual({ kind: "error" });
  });
});

describe("key changes", () => {
  it("creates a key and keeps the secret apart from the row", async () => {
    const fetchMock = answer(201, { ...row, key: KEY });
    vi.stubGlobal("fetch", fetchMock);
    expect(await createKey("app")).toEqual({ ok: true, key: KEY, row });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/v1/account/keys");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ label: "app" });
  });

  it("reports the key limit, and refuses an answer without a real key", async () => {
    vi.stubGlobal("fetch", answer(409, { error: { code: "key_limit" } }));
    expect(await createKey("x")).toEqual({ ok: false, limit: true });
    vi.stubGlobal("fetch", answer(201, { ...row, key: "short" }));
    expect(await createKey("x")).toEqual({ ok: false, limit: false });
  });

  it("revokes and reads usage, with failures as false and null", async () => {
    vi.stubGlobal("fetch", answer(200, row));
    expect(await revokeKey(row.id)).toBe(true);
    vi.stubGlobal("fetch", answer(404, { error: { code: "not_found" } }));
    expect(await revokeKey(row.id)).toBe(false);
    vi.stubGlobal("fetch", answer(200, { usedThisMonth: 7, resetsAt: "x", usage: [] }));
    expect(await keyUsage(row.id, 30)).toMatchObject({ usedThisMonth: 7 });
    vi.stubGlobal("fetch", answer(500, {}));
    expect(await keyUsage(row.id, 30)).toBeNull();
    // Unread rules are never "no rules": the form would overwrite what the owner set.
    expect(await loadPolicies(row.id)).toBeNull();
    vi.stubGlobal("fetch", answer(200, { policies: [{ chain: "x", policy: {}, updatedAt: "x" }] }));
    expect(await loadPolicies(row.id)).toBeNull();
  });
});

describe("writes without a body", () => {
  it("send no JSON content type, which the API would refuse as an empty JSON body", async () => {
    const fetchMock = answer(204, {});
    vi.stubGlobal("fetch", fetchMock);
    await signOut();
    await revokeKey(row.id);
    for (const [url, init] of fetchMock.mock.calls as unknown as [string, RequestInit][]) {
      const headers = init.headers as Record<string, string>;
      expect(headers["content-type"], url).toBeUndefined();
      expect(init.body, url).toBeUndefined();
    }
  });
});
