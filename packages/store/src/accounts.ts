import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { type ApiKeyRow, apiKeyRow, COLUMNS, createApiKey } from "./api-keys.js";
import type { Queryable, Sql } from "./sql.js";

/** Developer accounts and sessions (TP.9, ADR-0018). */
export const accountRow = z.object({
  id: z.string().uuid(),
  /** What the page shows: a GitHub login or a Google e-mail. */
  name: z.string(),
  /** The e-mail the sign-in provider verified (TB.24g-2), for account mail; null: none. */
  email: z.string().nullable(),
  created_at: z.coerce.date(),
  signed_in_at: z.coerce.date(),
});
export type AccountRow = z.infer<typeof accountRow>;

/** The sign-in providers (ADR-0018, ADR-0019); the identities table checks the same list. */
export const PROVIDERS = ["github", "google"] as const;
export type Provider = (typeof PROVIDERS)[number];

/** Live keys one account may hold (ADR-0018). */
export const MAX_ACCOUNT_KEYS = 5;
export const SESSION_DAYS = 30;

export class KeyLimitError extends Error {
  override name = "KeyLimitError";
}

const sha256 = (token: string) => createHash("sha256").update(token).digest("hex");
const ACCOUNT_COLUMNS = "id, name, email, created_at, signed_in_at";

/**
 * The account behind a provider's user, created on first sign-in; its name is kept current.
 * Accounts are never joined by e-mail: the same person through GitHub and through Google has
 * two accounts, so one provider can never open another provider's account (ADR-0019).
 */
export function signIn(
  sql: Sql,
  provider: Provider,
  subject: string,
  name: string,
  email: string | null = null,
): Promise<AccountRow & { created: boolean }> {
  return sql.transaction(async (tx) => {
    const { rows: found } = await tx.query(
      "SELECT account_id FROM identities WHERE provider = $1 AND subject = $2 FOR UPDATE",
      [provider, subject],
    );
    const known = z.array(z.object({ account_id: z.string().uuid() })).parse(found)[0];
    if (known) {
      // A verified e-mail replaces the kept one; none from the provider keeps it.
      const { rows } = await tx.query(
        `UPDATE accounts SET name = $2, email = coalesce($3, email), signed_in_at = now()
         WHERE id = $1 RETURNING ${ACCOUNT_COLUMNS}`,
        [known.account_id, name, email],
      );
      return { ...accountRow.parse(rows[0]), created: false };
    }
    const { rows } = await tx.query(
      `INSERT INTO accounts (name, email) VALUES ($1, $2) RETURNING ${ACCOUNT_COLUMNS}`,
      [name, email],
    );
    const account = { ...accountRow.parse(rows[0]), created: true };
    await tx.query("INSERT INTO identities (provider, subject, account_id) VALUES ($1, $2, $3)", [
      provider,
      subject,
      account.id,
    ]);
    return account;
  });
}

/** Whether the account is reached through one of these identities (`<provider>:<subject>`). */
export async function hasIdentity(
  q: Queryable,
  accountId: string,
  identities: readonly string[],
): Promise<boolean> {
  const { rows } = await q.query(
    "SELECT 1 FROM identities WHERE account_id = $1 AND provider || ':' || subject = ANY($2)",
    [accountId, [...identities]],
  );
  return rows.length > 0;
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
    `SELECT a.id, a.name, a.email, a.created_at, a.signed_in_at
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

/** When the account accepted this version of the terms (ADR-0037); null: not yet. */
export async function termsAcceptedAt(
  q: Queryable,
  accountId: string,
  version: string,
): Promise<Date | null> {
  const { rows } = await q.query(
    "SELECT accepted_at FROM terms_acceptances WHERE account_id = $1 AND version = $2",
    [accountId, version],
  );
  return rows[0] ? z.object({ accepted_at: z.coerce.date() }).parse(rows[0]).accepted_at : null;
}

/** Records the acceptance; accepting again keeps the first time. */
export async function acceptTerms(
  q: Queryable,
  accountId: string,
  version: string,
  now: Date,
): Promise<Date> {
  await q.query(
    `INSERT INTO terms_acceptances (account_id, version, accepted_at) VALUES ($1, $2, $3)
     ON CONFLICT DO NOTHING`,
    [accountId, version, now.toISOString()],
  );
  const at = await termsAcceptedAt(q, accountId, version);
  if (!at) throw new Error("the acceptance was not stored");
  return at;
}
