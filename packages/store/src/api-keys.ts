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
  plan: z.string(),
  created_at: z.coerce.date(),
  revoked_at: z.coerce.date().nullable(),
});
export type ApiKeyRow = z.infer<typeof apiKeyRow>;

/** The caller a key belongs to, as the API sees it. */
export interface ApiKeyOwner {
  id: string;
  /** The account whose keys share the plan's limits (TP.7b); null: a key of its own. */
  accountId: string | null;
  prefix: string;
  label: string;
  plan: string;
  /** Verdicts allowed per UTC calendar month; null: no limit. */
  monthlyChecks: number | null;
  /** Requests allowed per minute (TP.7a), for all keys of the account; null: no limit. */
  perMinute: number | null;
  /** Whether the key may read the threat feed (TP.12). */
  threatFeed: boolean;
}

const ownerRow = apiKeyRow.extend({
  account_id: z.string().uuid().nullable(),
  monthly_checks: z.number().int().positive().nullable(),
  per_minute: z.number().int().positive().nullable(),
  threat_feed: z.boolean(),
});
/** The plan in force: the account's, or the key's own when it has no account (TP.7b). */
export const COLUMNS = `id, prefix, label,
  coalesce((SELECT a.plan FROM accounts a WHERE a.id = api_keys.account_id), api_keys.plan) AS plan,
  created_at, revoked_at`;

/** Plans are data: a name the plans table does not hold is refused with the ones it does. */
async function assertPlan(q: Queryable, plan: string): Promise<void> {
  const { rows } = await q.query("SELECT name FROM plans ORDER BY name");
  const names = z
    .array(z.object({ name: z.string() }))
    .parse(rows)
    .map((r) => r.name);
  if (!names.includes(plan)) throw new Error(`unknown plan ${plan} (plans: ${names.join(", ")})`);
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
  plan = "free",
  accountId: string | null = null,
): Promise<{ key: string; row: ApiKeyRow }> {
  if (label.trim() === "") throw new Error("a key needs a label (who it is for)");
  await assertPlan(q, plan);
  const key = KEY_PREFIX + randomBytes(32).toString("base64url");
  const { rows } = await q.query(
    `INSERT INTO api_keys (key_hash, prefix, label, plan, account_id) VALUES ($1, $2, $3, $4, $5)
     RETURNING ${COLUMNS}`,
    [hashKey(key), key.slice(0, PREFIX_LENGTH), label.trim(), plan, accountId],
  );
  return { key, row: apiKeyRow.parse(rows[0]) };
}

/** The live key's owner, or null when the key is unknown or revoked. */
export async function findApiKey(q: Queryable, key: string): Promise<ApiKeyOwner | null> {
  if (!isManagedKey(key)) return null;
  const { rows } = await q.query(
    `SELECT k.id, k.account_id, k.prefix, k.label, p.name AS plan, k.created_at, k.revoked_at,
            p.monthly_checks, p.per_minute, p.threat_feed
     FROM api_keys k
     LEFT JOIN accounts a ON a.id = k.account_id
     JOIN plans p ON p.name = coalesce(a.plan, k.plan)
     WHERE k.key_hash = $1 AND k.revoked_at IS NULL`,
    [hashKey(key)],
  );
  const row = rows[0] ? ownerRow.parse(rows[0]) : null;
  return row
    ? {
        id: row.id,
        accountId: row.account_id,
        prefix: row.prefix,
        label: row.label,
        plan: row.plan,
        monthlyChecks: row.monthly_checks,
        perMinute: row.per_minute,
        threatFeed: row.threat_feed,
      }
    : null;
}

export async function listApiKeys(q: Queryable): Promise<ApiKeyRow[]> {
  const { rows } = await q.query(`SELECT ${COLUMNS} FROM api_keys ORDER BY created_at`);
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
     RETURNING ${COLUMNS}`,
    [idOrPrefix],
  );
  return z.array(apiKeyRow).parse(rows);
}

/**
 * Moves one live key (by id, or by a prefix that names exactly one) to another plan. The plan
 * of a key that belongs to an account is the account's, so all its keys move with it (TP.7b).
 */
export async function setKeyPlan(
  q: Queryable,
  idOrPrefix: string,
  plan: string,
): Promise<ApiKeyRow[]> {
  await assertPlan(q, plan);
  const byId = z.string().uuid().safeParse(idOrPrefix).success;
  const where = byId ? "id = $1" : "prefix = $1";
  const { rows: live } = await q.query(
    `SELECT id FROM api_keys WHERE ${where} AND revoked_at IS NULL`,
    [idOrPrefix],
  );
  if (live.length > 1) {
    throw new Error(`${live.length} live keys start with ${idOrPrefix}: name one by its id`);
  }
  const id = z.array(z.object({ id: z.string().uuid() })).parse(live)[0]?.id;
  if (!id) return [];
  const { rows: moved } = await q.query(
    `UPDATE accounts SET plan = $2
     WHERE id = (SELECT account_id FROM api_keys WHERE id = $1) RETURNING id`,
    [id, plan],
  );
  if (moved.length === 0) await q.query("UPDATE api_keys SET plan = $2 WHERE id = $1", [id, plan]);
  const { rows } = await q.query(`SELECT ${COLUMNS} FROM api_keys WHERE id = $1`, [id]);
  return z.array(apiKeyRow).parse(rows);
}
