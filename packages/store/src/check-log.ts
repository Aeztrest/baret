import { z } from "zod";
import type { Queryable, Sql } from "./sql.js";

/** One `/v1/analyze` call, as received and as answered (TP.5, ADR-0016 §3). */
export interface CheckLogEntry {
  caller: "owner" | "managed" | "anonymous";
  keyId: string | null;
  status: number;
  chain: string | null;
  decision: string | null;
  durationMs: number;
  engineVersion: string;
  requestId: string;
  clientIp: string | null;
  userAgent: string | null;
  origin: string | null;
  /** The parsed request body; null when it was not JSON. */
  request: unknown;
  /** The parsed answer (verdict or error envelope); null when it was not JSON. */
  response: unknown;
}

/**
 * jsonb refuses the NUL character, which a caller may put in any string. It is replaced so a
 * hostile body is still logged (marked by the replacement character) instead of lost.
 */
function toJsonb(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return JSON.stringify(value).replaceAll("\\u0000", "\\ufffd");
}

export async function logCheck(q: Queryable, e: CheckLogEntry): Promise<void> {
  await q.query(
    `INSERT INTO check_log (caller, key_id, status, chain, decision, duration_ms, engine_version,
       request_id, client_ip, user_agent, origin, request, response)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13::jsonb)`,
    [
      e.caller,
      e.keyId,
      e.status,
      e.chain,
      e.decision,
      Math.round(e.durationMs),
      e.engineVersion,
      e.requestId,
      e.clientIp,
      e.userAgent,
      e.origin,
      toJsonb(e.request),
      toJsonb(e.response),
    ],
  );
}

/** Days a client IP is kept, and days a whole record is kept (ADR-0037, /privacy). */
export const IP_DAYS = 90;
export const CHECK_LOG_DAYS = 365;

/**
 * Applies the limits. An erased IP becomes one fixed word, not NULL: the threat feed counts
 * distinct callers, and a NULL would make every old open call a caller of its own.
 */
export async function pruneCheckLog(
  sql: Sql,
  now: Date,
): Promise<{ deleted: number; ipsErased: number }> {
  const before = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
  const count = z.object({ n: z.coerce.number().int() });
  return sql.transaction(async (tx) => {
    const { rows: deleted } = await tx.query(
      `WITH gone AS (DELETE FROM check_log WHERE at < $1 RETURNING request_id),
            reviews AS (DELETE FROM check_review
                        WHERE request_id IN (SELECT request_id FROM gone))
       SELECT count(*) AS n FROM gone`,
      [before(CHECK_LOG_DAYS)],
    );
    const { rows: erased } = await tx.query(
      `WITH erased AS (UPDATE check_log SET client_ip = 'erased'
                       WHERE at < $1 AND client_ip <> 'erased' RETURNING 1)
       SELECT count(*) AS n FROM erased`,
      [before(IP_DAYS)],
    );
    return { deleted: count.parse(deleted[0]).n, ipsErased: count.parse(erased[0]).n };
  });
}
