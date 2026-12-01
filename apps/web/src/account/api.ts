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
  account: z.object({ login: z.string(), createdAt: z.string() }),
  keys: z.array(key),
  maxKeys: z.number().int().positive(),
});
export type Account = z.infer<typeof accountAnswer>;

const created = key.extend({ key: z.string().regex(/^bk_[A-Za-z0-9_-]{43}$/) });
const usage = z.object({ usedThisMonth: z.number().int().nonnegative() });
const errorAnswer = z.object({ error: z.object({ code: z.string() }) });

/** The account, or why there is none: signed out, sign-in not set up, or an error. */
export type AccountState =
  | { kind: "signedIn"; account: Account }
  | { kind: "signedOut" }
  | { kind: "unavailable" }
  | { kind: "error" };

async function errorCode(res: Response): Promise<string | null> {
  const parsed = errorAnswer.safeParse(await res.json().catch(() => null));
  return parsed.success ? parsed.data.error.code : null;
}

export async function loadAccount(signal?: AbortSignal): Promise<AccountState> {
  try {
    const res = await fetch(`${BASE}/account`, {
      headers: { accept: "application/json" },
      ...(signal ? { signal } : {}),
    });
    if (res.status === 401) return { kind: "signedOut" };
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
const write = (method: "POST" | "DELETE", path: string, body?: object) =>
  fetch(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", accept: "application/json" },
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

export const SIGN_IN_URL = `${BASE}/auth/github`;
