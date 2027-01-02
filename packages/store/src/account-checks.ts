import { z } from "zod";
import type { Queryable } from "./sql.js";

/**
 * The checks an account's own keys asked for (ADR-0040), newest first, blocked and refused
 * ones too: what the owner's agents are doing now. Read from the check log, so it starts
 * from the account's id and leaves out what the owner has no use for (client IP, the raw
 * request). Without the check log there is nothing to show.
 */
export const MAX_CHECKS_PAGE = 100;

export interface AccountCheck {
  id: string;
  keyId: string;
  label: string;
  at: Date;
  chain: string | null;
  /** The HTTP status; only 200 carries a decision. */
  status: number;
  /** The error's code when there was no verdict. */
  error: string | null;
  decision: string | null;
  durationMs: number;
  /** What was asked about (`call`, `typed-data`, …). */
  kind: string | null;
  /** The site the agent was talking to. */
  origin: string | null;
  /** As answered and as received: the caller reads them with its own schemas. */
  findings: unknown;
  changes: unknown;
  requirements: unknown;
}

/** Strings a caller wrote are cut, so a page cannot be made large by one agent. */
const MAX_TEXT = 300;
const text = z
  .string()
  .nullable()
  .transform((s) => s?.slice(0, MAX_TEXT) ?? null);

const checkRow = z.object({
  id: z.string(),
  key_id: z.string(),
  label: z.string(),
  at: z.coerce.date(),
  chain: text,
  status: z.number().int(),
  error: text,
  decision: z.string().nullable(),
  duration_ms: z.number().int(),
  kind: text,
  origin: text,
  findings: z.unknown(),
  changes: z.unknown(),
  requirements: z.unknown(),
});

/**
 * `after`: only checks newer than that id; `before`: only older ones. `more` says that the
 * page was cut short, so a caller that asked with `after` has a gap and starts again.
 */
export async function accountChecks(
  q: Queryable,
  accountId: string,
  page: {
    keyId?: string | undefined;
    after?: string | undefined;
    before?: string | undefined;
    limit: number;
  },
): Promise<{ checks: AccountCheck[]; more: boolean }> {
  if (!Number.isInteger(page.limit) || page.limit < 1 || page.limit > MAX_CHECKS_PAGE) {
    throw new RangeError(`limit must be 1..${MAX_CHECKS_PAGE}`);
  }
  // Per key first, so each key reads only the end of its own index.
  const { rows } = await q.query(
    `SELECT c.id::text AS id, k.id::text AS key_id, k.label, c.at, c.chain, c.status,
            c.response->'error'->>'code' AS error, c.decision, c.duration_ms,
            c.request->'request'->>'kind' AS kind,
            coalesce(c.request->'payment'->>'origin', c.request->>'origin') AS origin,
            c.response->'findings' AS findings, c.response->'estimatedChanges' AS changes,
            c.request->'payment'->'requirements' AS requirements
     FROM api_keys k CROSS JOIN LATERAL (
       SELECT * FROM check_log l
       WHERE l.key_id = k.id AND ($3::bigint IS NULL OR l.id > $3::bigint)
         AND ($4::bigint IS NULL OR l.id < $4::bigint)
       ORDER BY l.id DESC LIMIT $5
     ) c
     WHERE k.account_id = $1 AND ($2::uuid IS NULL OR k.id = $2::uuid)
     ORDER BY c.id DESC LIMIT $5`,
    [accountId, page.keyId ?? null, page.after ?? null, page.before ?? null, page.limit + 1],
  );
  const found = z.array(checkRow).parse(rows);
  return {
    checks: found.slice(0, page.limit).map(({ key_id, duration_ms, ...r }) => ({
      ...r,
      keyId: key_id,
      durationMs: duration_ms,
      findings: r.findings ?? null,
      changes: r.changes ?? null,
      requirements: r.requirements ?? null,
    })),
    more: found.length > page.limit,
  };
}
