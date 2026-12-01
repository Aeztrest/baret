import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { type ApiKeyRow, apiKeyRow, COLUMNS, createApiKey } from "./api-keys.js";
import type { Queryable, Sql } from "./sql.js";

/** Developer accounts and sessions (TP.9, ADR-0018). */
export const accountRow = z.object({
  id: z.string().uuid(),
  github_id: z.coerce.number().int().positive(),
  login: z.string(),
  created_at: z.coerce.date(),
  signed_in_at: z.coerce.date(),
});
export type AccountRow = z.infer<typeof accountRow>;

/** Live keys one account may hold (ADR-0018). */
export const MAX_ACCOUNT_KEYS = 5;
export const SESSION_DAYS = 30;

export class KeyLimitError extends Error {
  override name = "KeyLimitError";
}

const sha256 = (token: string) => createHash("sha256").update(token).digest("hex");
const ACCOUNT_COLUMNS = "id, github_id, login, created_at, signed_in_at";

/** The account for a GitHub user, created on first sign-in; the login is kept current. */
export async function upsertGithubAccount(
  q: Queryable,
  githubId: number,
  login: string,
): Promise<AccountRow> {
  const { rows } = await q.query(
    `INSERT INTO accounts (github_id, login) VALUES ($1, $2)
     ON CONFLICT (github_id) DO UPDATE SET login = excluded.login, signed_in_at = now()
     RETURNING ${ACCOUNT_COLUMNS}`,
    [githubId, login],
  );
  return accountRow.parse(rows[0]);
}

/** A new session token, returned once; only its hash is stored. */
export async function createSession(q: Queryable, accountId: string, now: Date): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(now.getTime() + SESSION_DAYS * 86_400_000);
  await q.query("INSERT INTO sessions (token_hash, account_id, expires_at) VALUES ($1, $2, $3)", [
    sha256(token),
    accountId,
    expires.toISOString(),
  ]);
  return token;
}

/** The account behind a live session, or null for an unknown or expired token. */
export async function findSession(
  q: Queryable,
  token: string,
  now: Date,
): Promise<AccountRow | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const { rows } = await q.query(
    `SELECT a.id, a.github_id, a.login, a.created_at, a.signed_in_at
     FROM sessions s JOIN accounts a ON a.id = s.account_id
     WHERE s.token_hash = $1 AND s.expires_at > $2`,
    [sha256(token), now.toISOString()],
  );
  return rows[0] ? accountRow.parse(rows[0]) : null;
}

export async function deleteSession(q: Queryable, token: string): Promise<void> {
  await q.query("DELETE FROM sessions WHERE token_hash = $1", [sha256(token)]);
}

export async function listAccountKeys(q: Queryable, accountId: string): Promise<ApiKeyRow[]> {
  const { rows } = await q.query(
    `SELECT ${COLUMNS} FROM api_keys WHERE account_id = $1 ORDER BY created_at`,
    [accountId],
  );
  return z.array(apiKeyRow).parse(rows);
}

/**
 * A Free key for the account, unless it already holds MAX_ACCOUNT_KEYS live ones. The
 * account row is locked for the count, so two requests at once cannot both pass it.
 */
export function createAccountKey(
  sql: Sql,
  accountId: string,
  label: string,
): Promise<{ key: string; row: ApiKeyRow }> {
  return sql.transaction(async (tx) => {
    await tx.query("SELECT id FROM accounts WHERE id = $1 FOR UPDATE", [accountId]);
    const { rows } = await tx.query(
      "SELECT count(*)::int AS live FROM api_keys WHERE account_id = $1 AND revoked_at IS NULL",
      [accountId],
    );
    const live = z.object({ live: z.number().int() }).parse(rows[0]).live;
    if (live >= MAX_ACCOUNT_KEYS) throw new KeyLimitError(`${live} live keys`);
    return createApiKey(tx, label, "free", accountId);
  });
}

/** Revokes one of the account's own live keys; another account's key is not touched. */
export async function revokeAccountKey(
  q: Queryable,
  accountId: string,
  keyId: string,
): Promise<ApiKeyRow | null> {
  if (!z.string().uuid().safeParse(keyId).success) return null;
  const { rows } = await q.query(
    `UPDATE api_keys SET revoked_at = now()
     WHERE id = $1 AND account_id = $2 AND revoked_at IS NULL RETURNING ${COLUMNS}`,
    [keyId, accountId],
  );
  return rows[0] ? apiKeyRow.parse(rows[0]) : null;
}

/** Whether a key belongs to the account (for reading its usage). */
export async function ownsKey(q: Queryable, accountId: string, keyId: string): Promise<boolean> {
  if (!z.string().uuid().safeParse(keyId).success) return false;
  const { rows } = await q.query("SELECT 1 FROM api_keys WHERE id = $1 AND account_id = $2", [
    keyId,
    accountId,
  ]);
  return rows.length > 0;
}
