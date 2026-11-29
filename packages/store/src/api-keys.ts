import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { Queryable } from "./sql.js";

/**
 * Managed API keys (TP.3, ADR-0016). A key is `bk_` + 32 random bytes (base64url): high
 * entropy, so a plain SHA-256 is enough to store it (no password stretching needed).
 */
const KEY_PREFIX = "bk_";
const PREFIX_LENGTH = 10; // "bk_" + 7 characters: enough to tell keys apart in a list

export const apiKeyRow = z.object({
  id: z.string().uuid(),
  prefix: z.string(),
  label: z.string(),
  created_at: z.coerce.date(),
  revoked_at: z.coerce.date().nullable(),
});
export type ApiKeyRow = z.infer<typeof apiKeyRow>;

/** The caller a key belongs to, as the API sees it. */
export interface ApiKeyOwner {
  id: string;
  prefix: string;
  label: string;
}

export function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/** Whether a string has the shape of a managed key (it may still be unknown or revoked). */
export function isManagedKey(key: string): boolean {
  return /^bk_[A-Za-z0-9_-]{43}$/.test(key);
}

export async function createApiKey(
  q: Queryable,
  label: string,
): Promise<{ key: string; row: ApiKeyRow }> {
  if (label.trim() === "") throw new Error("a key needs a label (who it is for)");
  const key = KEY_PREFIX + randomBytes(32).toString("base64url");
  const { rows } = await q.query(
    `INSERT INTO api_keys (key_hash, prefix, label) VALUES ($1, $2, $3)
     RETURNING id, prefix, label, created_at, revoked_at`,
    [hashKey(key), key.slice(0, PREFIX_LENGTH), label.trim()],
  );
  return { key, row: apiKeyRow.parse(rows[0]) };
}

/** The live key's owner, or null when the key is unknown or revoked. */
export async function findApiKey(q: Queryable, key: string): Promise<ApiKeyOwner | null> {
  if (!isManagedKey(key)) return null;
  const { rows } = await q.query(
    `SELECT id, prefix, label, created_at, revoked_at FROM api_keys
     WHERE key_hash = $1 AND revoked_at IS NULL`,
    [hashKey(key)],
  );
  const row = rows[0] ? apiKeyRow.parse(rows[0]) : null;
  return row ? { id: row.id, prefix: row.prefix, label: row.label } : null;
}

export async function listApiKeys(q: Queryable): Promise<ApiKeyRow[]> {
  const { rows } = await q.query(
    "SELECT id, prefix, label, created_at, revoked_at FROM api_keys ORDER BY created_at",
  );
  return z.array(apiKeyRow).parse(rows);
}

/**
 * Revokes by id or by prefix. A prefix that matches more than one live key revokes none:
 * the owner must name the key exactly. Returns the revoked rows.
 */
export async function revokeApiKey(q: Queryable, idOrPrefix: string): Promise<ApiKeyRow[]> {
  const byId = z.string().uuid().safeParse(idOrPrefix).success;
  const where = byId ? "id = $1" : "prefix = $1";
  const { rows: live } = await q.query(
    `SELECT id FROM api_keys WHERE ${where} AND revoked_at IS NULL`,
    [idOrPrefix],
  );
  if (live.length > 1) {
    throw new Error(`${live.length} live keys start with ${idOrPrefix}: revoke one by its id`);
  }
  const { rows } = await q.query(
    `UPDATE api_keys SET revoked_at = now() WHERE ${where} AND revoked_at IS NULL
     RETURNING id, prefix, label, created_at, revoked_at`,
    [idOrPrefix],
  );
  return z.array(apiKeyRow).parse(rows);
}
