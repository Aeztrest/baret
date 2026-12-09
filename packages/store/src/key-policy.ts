import { z } from "zod";
import type { Queryable } from "./sql.js";

/**
 * The owner's policy bound to a managed key, per chain (TB.3c, ADR-0024). The store keeps
 * it as JSON: the API validates it against GuardPolicy before writing and after reading.
 */
export interface KeyPolicyRow {
  chain: string;
  policy: unknown;
  updatedAt: Date;
}

const row = z.object({
  chain: z.string(),
  policy: z.unknown(),
  updated_at: z.coerce.date(),
});

/** The policy bound to a key on a chain, or null when the request's own policy applies. */
export async function keyPolicy(q: Queryable, keyId: string, chain: string): Promise<unknown> {
  const { rows } = await q.query(
    "SELECT policy FROM api_key_policies WHERE key_id = $1 AND chain = $2",
    [keyId, chain],
  );
  return rows[0] ? (rows[0] as { policy: unknown }).policy : null;
}

export async function keyPolicies(q: Queryable, keyId: string): Promise<KeyPolicyRow[]> {
  const { rows } = await q.query(
    "SELECT chain, policy, updated_at FROM api_key_policies WHERE key_id = $1 ORDER BY chain",
    [keyId],
  );
  return z
    .array(row)
    .parse(rows)
    .map((r) => ({ chain: r.chain, policy: r.policy, updatedAt: r.updated_at }));
}

/** Binds (or, with null, unbinds) a policy. The caller has validated it. */
export async function setKeyPolicy(
  q: Queryable,
  keyId: string,
  chain: string,
  policy: unknown,
): Promise<void> {
  if (policy === null) {
    await q.query("DELETE FROM api_key_policies WHERE key_id = $1 AND chain = $2", [keyId, chain]);
    return;
  }
  await q.query(
    `INSERT INTO api_key_policies (key_id, chain, policy) VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (key_id, chain) DO UPDATE SET policy = EXCLUDED.policy, updated_at = now()`,
    [keyId, chain, JSON.stringify(policy)],
  );
}
