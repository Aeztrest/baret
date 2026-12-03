import { z } from "zod";

/**
 * The account routes (ADR-0018), through the site's own /api rewrite, so the session cookie
 * is first-party. Every answer is read with a schema; anything else is an error.
 */
const BASE = "/api/v1";

const key = z.object({
  id: z.string(),
  prefix: z.string(),
  label: z.string(),
  plan: z.string(),
  createdAt: z.string(),
  revokedAt: z.string().nullable(),
});
export type AccountKey = z.infer<typeof key>;

const accountAnswer = z.object({
  account: z.object({ name: z.string(), createdAt: z.string() }),
  keys: z.array(key),
  maxKeys: z.number().int().positive(),
});
export type Account = z.infer<typeof accountAnswer>;

const created = key.extend({ key: z.string().regex(/^bk_[A-Za-z0-9_-]{43}$/) });
const usage = z.object({ usedThisMonth: z.number().int().nonnegative() });
const errorAnswer = z.object({ error: z.object({ code: z.string() }) });

/** The sign-in providers the API may offer (ADR-0018, ADR-0019). */
export const PROVIDERS = ["github", "google"] as const;
export type Provider = (typeof PROVIDERS)[number];
const providersAnswer = z.object({ providers: z.array(z.string()) });

/** The account, or why there is none: signed out, sign-in not set up, or an error. */
export type AccountState =
  | { kind: "signedIn"; account: Account }
  | { kind: "signedOut"; providers: Provider[] }
  | { kind: "unavailable" }
  | { kind: "error" };

async function errorCode(res: Response): Promise<string | null> {
  const parsed = errorAnswer.safeParse(await res.json().catch(() => null));
  return parsed.success ? parsed.data.error.code : null;
}

/** Signed out: the buttons to show are the providers the API has set up; none is "not open". */
async function signedOut(signal?: AbortSignal): Promise<AccountState> {
  const res = await fetch(`${BASE}/auth/providers`, signal ? { signal } : {});
  const parsed = providersAnswer.safeParse(await res.json().catch(() => null));
  if (!res.ok || !parsed.success) return { kind: "error" };
  const providers = PROVIDERS.filter((p) => parsed.data.providers.includes(p));
  return providers.length > 0 ? { kind: "signedOut", providers } : { kind: "unavailable" };
}

export async function loadAccount(signal?: AbortSignal): Promise<AccountState> {
  try {
    const res = await fetch(`${BASE}/account`, {
      headers: { accept: "application/json" },
      ...(signal ? { signal } : {}),
    });
    if (res.status === 401) return signedOut(signal);
    if (res.status === 503 && (await errorCode(res)) === "sign_in_unavailable") {
      return { kind: "unavailable" };
    }
    if (!res.ok) return { kind: "error" };
    const parsed = accountAnswer.safeParse(await res.json());
    return parsed.success ? { kind: "signedIn", account: parsed.data } : { kind: "error" };
  } catch {
    return { kind: "error" };
  }
}

/** Account writes are JSON from this origin (the API checks the Origin, ADR-0018). */
// A JSON content type only with a body: the API refuses an empty JSON body (400), which
// once made sign-out and revoke do nothing.
const write = (method: "POST" | "DELETE", path: string, body?: object) =>
  fetch(`${BASE}${path}`, {
    method,
    headers: body
      ? { "content-type": "application/json", accept: "application/json" }
      : { accept: "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

export async function createKey(
  label: string,
): Promise<{ ok: true; key: string; row: AccountKey } | { ok: false; limit: boolean }> {
  try {
    const res = await write("POST", "/account/keys", { label });
    if (res.status === 409) return { ok: false, limit: true };
    const parsed = created.safeParse(await res.json().catch(() => null));
    if (res.status !== 201 || !parsed.success) return { ok: false, limit: false };
    const { key: secret, ...row } = parsed.data;
    return { ok: true, key: secret, row };
  } catch {
    return { ok: false, limit: false };
  }
}

export async function revokeKey(id: string): Promise<boolean> {
  try {
    return (await write("DELETE", `/account/keys/${encodeURIComponent(id)}`)).ok;
  } catch {
    return false;
  }
}

/** This month's checks for one own key; null when it could not be read. */
export async function monthUsage(id: string, signal?: AbortSignal): Promise<number | null> {
  try {
    const res = await fetch(`${BASE}/account/keys/${encodeURIComponent(id)}/usage?days=1`, {
      ...(signal ? { signal } : {}),
    });
    const parsed = usage.safeParse(await res.json().catch(() => null));
    return res.ok && parsed.success ? parsed.data.usedThisMonth : null;
  } catch {
    return null;
  }
}

export async function signOut(): Promise<void> {
  await write("POST", "/auth/logout").catch(() => {});
}

/** A full navigation, not a fetch: the API answers with a redirect to the provider. */
export const signInUrl = (provider: Provider) => `${BASE}/auth/${provider}`;

/**
 * The provider this browser last signed in with, kept in the browser only (never sent):
 * a convenience, so a missing or blocked storage just means no "last used" mark.
 */
const LAST_PROVIDER = "baret.account.lastProvider";

export function rememberProvider(provider: Provider): void {
  try {
    window.localStorage.setItem(LAST_PROVIDER, provider);
  } catch {}
}

export function lastProvider(): Provider | null {
  try {
    const value = window.localStorage.getItem(LAST_PROVIDER);
    return PROVIDERS.find((p) => p === value) ?? null;
  } catch {
    return null;
  }
}

/** The `signedin` query the API's callback adds after a sign-in that worked. */
export function signedInWith(search: string): Provider | null {
  const value = new URLSearchParams(search).get("signedin");
  return PROVIDERS.find((p) => p === value) ?? null;
}
