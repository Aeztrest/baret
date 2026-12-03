import { z } from "zod";
import { EACH_FINDING, EACH_VALUE } from "./data-report.js";
import type { Queryable } from "./sql.js";

/**
 * The threat feed (TP.12): indicators drawn from the check log. The store does not know which
 * codes are threats; the caller passes the taxonomy (`@baret/core` THREAT_INDICATORS), so
 * this package stays free of the engine.
 *
 * What leaves the database here is derived only: a public chain address or contract, the
 * codes that flagged it, counts and dates. Never a request, a key, a client IP or a user agent
 * (`callers` is a count of distinct ones).
 */
export interface ThreatScope {
  /** (code, value key) pairs that make an indicator. */
  indicators: readonly { code: string; key: string }[];
  /** Codes from a reviewed list: one sighting is high confidence. */
  curated: readonly string[];
  /** Distinct callers for high and medium confidence. */
  confidence: { highCallers: number; mediumCallers: number };
  /** Calls from these origins are not threat intelligence (Baret's own demo sites). */
  excludeOrigins: readonly string[];
  /** Leave out owner-key calls (Baret's own tests and checks). */
  excludeOwner: boolean;
  /**
   * Leave out calls whose user agent starts with one of these (Baret's own scripts: the
   * benchmark, the verify scripts). Hiding one's own calls is all a spoofed agent can do.
   */
  excludeUserAgents: readonly string[];
}

export type ConfidenceLevel = "low" | "medium" | "high";

export interface ThreatQuery {
  chain?: string;
  /** Only indicators that one of these codes named. */
  codes?: readonly string[];
  since?: Date;
  minConfidence?: ConfidenceLevel;
  limit: number;
  /** From the previous page's `nextCursor`. */
  cursor?: string;
}

const int = z.coerce.number().int();
const indicatorRow = z.object({
  chain: z.string(),
  addr: z.string(),
  address: z.string(),
  named: int,
  blocking: int,
  callers: int,
  first: z.coerce.date(),
  last: z.coerce.date(),
  confidence: z.enum(["low", "medium", "high"]),
  codes: z.array(z.object({ code: z.string(), named: int, blocking: int })),
});

export interface ThreatIndicator {
  chain: string;
  address: string;
  confidence: ConfidenceLevel;
  seen: {
    /** Findings that named this indicator. */
    named: number;
    /** Of those, findings that blocked under the caller's policy. */
    blocking: number;
    /** Distinct callers (managed keys, or client addresses for open calls). */
    callers: number;
    firstSeen: string;
    lastSeen: string;
  };
  codes: { code: string; named: number; blocking: number }[];
}

export interface ThreatPage {
  indicators: ThreatIndicator[];
  nextCursor: string | null;
}

/** An indicator must look like an address: no spaces or sentences ("no recipient"). */
const ADDRESS_LIKE = "^[A-Za-z0-9._:-]{3,200}$";
const RANK: Record<ConfidenceLevel, number> = { low: 1, medium: 2, high: 3 };

const cursorSchema = z.tuple([z.string(), z.string(), z.string()]);

function encodeCursor(last: Date, chain: string, addr: string): string {
  return Buffer.from(JSON.stringify([last.toISOString(), chain, addr])).toString("base64url");
}

/** A cursor this module wrote, or null for anything else. */
export function decodeCursor(cursor: string): [Date, string, string] | null {
  try {
    const [at, chain, addr] = cursorSchema.parse(
      JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")),
    );
    const d = new Date(at);
    return Number.isNaN(d.getTime()) ? null : [d, chain, addr];
  } catch {
    return null;
  }
}

/** Collects positional parameters: `at(v)` adds `v` and returns its `$n`. */
function params() {
  const values: unknown[] = [];
  const at = (v: unknown) => {
    values.push(v);
    return `$${values.length}`;
  };
  return { values, at };
}

/** Every sighting of an indicator: one row per (logged call, finding, indicator value). */
function hitsCte(scope: ThreatScope, at: (v: unknown) => string): string {
  const codes = at(scope.indicators.map((i) => i.code));
  const keys = at(scope.indicators.map((i) => i.key));
  const origins = at(scope.excludeOrigins);
  const agents = at(scope.excludeUserAgents.map((p) => `${p.replace(/[\\%_]/g, "\\$&")}%`));
  return `hits AS (
    SELECT c.chain, lower(v.value) AS addr, v.value, f->>'code' AS code,
           (f->>'blocking') = 'true' AS blocking, c.at,
           coalesce(c.key_id::text, c.client_ip, c.request_id) AS caller
    ${EACH_FINDING} ${EACH_VALUE}
    JOIN unnest(${codes}::text[], ${keys}::text[]) AS ind(code, key)
      ON ind.code = f->>'code' AND ind.key = v.key
    WHERE c.status = 200 AND c.chain IS NOT NULL
      AND v.value ~ '${ADDRESS_LIKE}'
      AND (c.origin IS NULL OR NOT (c.origin = ANY(${origins}::text[])))
      AND NOT (coalesce(c.user_agent, '') LIKE ANY(${agents}::text[]))
      ${scope.excludeOwner ? "AND c.caller <> 'owner'" : ""}
  )`;
}

export async function threatIndicators(
  q: Queryable,
  scope: ThreatScope,
  query: ThreatQuery,
): Promise<ThreatPage> {
  const { values, at } = params();
  const cte = hitsCte(scope, at);
  const curated = at(scope.curated);
  const high = at(scope.confidence.highCallers);
  const medium = at(scope.confidence.mediumCallers);
  const confidence = `CASE WHEN bool_or(h.code = ANY(${curated}::text[]))
      OR count(DISTINCT h.caller) >= ${high} THEN 'high'
    WHEN count(DISTINCT h.caller) >= ${medium} THEN 'medium' ELSE 'low' END`;
  const where: string[] = [];
  if (query.chain) where.push(`h.chain = ${at(query.chain)}`);
  if (query.since) where.push(`h.at >= ${at(query.since.toISOString())}::timestamptz`);
  const having: string[] = [];
  if (query.codes) having.push(`bool_or(h.code = ANY(${at(query.codes)}::text[]))`);
  if (query.minConfidence && query.minConfidence !== "low") {
    having.push(
      `(CASE ${confidence} WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END) >= ${at(RANK[query.minConfidence])}`,
    );
  }
  if (query.cursor) {
    const c = decodeCursor(query.cursor);
    if (!c) throw new RangeError("cursor");
    having.push(
      `(max(h.at), h.chain, h.addr) < (${at(c[0].toISOString())}::timestamptz, ${at(c[1])}, ${at(c[2])})`,
    );
  }
  const limit = at(query.limit + 1);
  const { rows } = await q.query(
    `WITH ${cte}
     SELECT h.chain, h.addr, min(h.value) AS address, count(*) AS named,
            count(*) FILTER (WHERE h.blocking) AS blocking,
            count(DISTINCT h.caller) AS callers, min(h.at) AS first, max(h.at) AS last,
            ${confidence} AS confidence,
            (SELECT coalesce(jsonb_agg(jsonb_build_object(
                      'code', x.code, 'named', x.named, 'blocking', x.blocking)
                    ORDER BY x.named DESC, x.code), '[]'::jsonb)
             FROM (SELECT h2.code, count(*) AS named,
                          count(*) FILTER (WHERE h2.blocking) AS blocking
                   FROM hits h2 WHERE h2.chain = h.chain AND h2.addr = h.addr
                   GROUP BY h2.code) x) AS codes
     FROM hits h
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     GROUP BY h.chain, h.addr
     ${having.length ? `HAVING ${having.join(" AND ")}` : ""}
     ORDER BY max(h.at) DESC, h.chain DESC, h.addr DESC
     LIMIT ${limit}`,
    values,
  );
  const parsed = z.array(indicatorRow).parse(rows);
  const page = parsed.slice(0, query.limit);
  const lastRow = page.at(-1);
  return {
    indicators: page.map((r) => ({
      chain: r.chain,
      address: r.address,
      confidence: r.confidence,
      seen: {
        named: r.named,
        blocking: r.blocking,
        callers: r.callers,
        firstSeen: r.first.toISOString(),
        lastSeen: r.last.toISOString(),
      },
      codes: r.codes,
    })),
    nextCursor:
      parsed.length > query.limit && lastRow
        ? encodeCursor(lastRow.last, lastRow.chain, lastRow.addr)
        : null,
  };
}

const statCodeRow = z.object({ code: z.string(), findings: int, indicators: int });
const statChainRow = z.object({ chain: z.string(), findings: int, indicators: int });
const statDayRow = z.object({ day: z.string(), code: z.string(), findings: int });
const totalsRow = z.object({ findings: int, indicators: int });

export interface ThreatStats {
  since: string;
  until: string;
  findings: number;
  indicators: number;
  byCode: z.infer<typeof statCodeRow>[];
  byChain: z.infer<typeof statChainRow>[];
  perDay: z.infer<typeof statDayRow>[];
}

export const MAX_THREAT_DAYS = 365;

/** Counts over a window, for trends: per code, per chain and per UTC day. */
export async function threatStats(
  q: Queryable,
  scope: ThreatScope,
  window: { days: number; chain?: string; now: Date },
): Promise<ThreatStats> {
  if (!Number.isInteger(window.days) || window.days < 1 || window.days > MAX_THREAT_DAYS) {
    throw new RangeError(`days: 1..${MAX_THREAT_DAYS}`);
  }
  const since = new Date(window.now.getTime() - window.days * 86_400_000);
  const run = async <T>(schema: z.ZodType<T>, select: string): Promise<T[]> => {
    const { values, at } = params();
    const cte = hitsCte(scope, at);
    const from = at(since.toISOString());
    const until = at(window.now.toISOString());
    const chain = at(window.chain ?? null);
    const sql = `WITH ${cte}, w AS (
        SELECT * FROM hits WHERE at > ${from}::timestamptz AND at <= ${until}::timestamptz
          AND (${chain}::text IS NULL OR chain = ${chain}::text))
      ${select}`;
    return z.array(schema).parse((await q.query(sql, values)).rows);
  };
  const [byCode, byChain, perDay, totals] = await Promise.all([
    run(
      statCodeRow,
      `SELECT code, count(*) AS findings, count(DISTINCT (chain, addr)) AS indicators
       FROM w GROUP BY code ORDER BY findings DESC, code`,
    ),
    run(
      statChainRow,
      `SELECT chain, count(*) AS findings, count(DISTINCT addr) AS indicators
       FROM w GROUP BY chain ORDER BY findings DESC, chain`,
    ),
    run(
      statDayRow,
      `SELECT to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, code, count(*) AS findings
       FROM w GROUP BY 1, code ORDER BY 1, code`,
    ),
    run(
      totalsRow,
      "SELECT count(*) AS findings, count(DISTINCT (chain, addr)) AS indicators FROM w",
    ),
  ]);
  return {
    since: since.toISOString(),
    until: window.now.toISOString(),
    findings: totals[0]?.findings ?? 0,
    indicators: totals[0]?.indicators ?? 0,
    byCode,
    byChain,
    perDay,
  };
}
