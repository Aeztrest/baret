import type { Queryable } from "./sql.js";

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
