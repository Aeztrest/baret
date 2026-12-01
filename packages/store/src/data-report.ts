import { z } from "zod";
import type { Queryable } from "./sql.js";

/**
 * What the check log holds (TP.6): the owner's question of 2026-11-29, "what data can we
 * collect". Counts only: no client IP leaves the database through this report, and the
 * addresses it lists are public chain addresses that a verdict flagged.
 */

/** Finding value keys that carry an address or contract (detectors in chain-evm, chain-near). */
export const ADDRESS_VALUE_KEYS = ["recipient", "contract", "address", "spender", "operator"];

/** Each finding of each logged answer as its own row `f` of `check_log c`. */
export const EACH_FINDING = `FROM check_log c
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(c.response->'findings') = 'array'
        THEN c.response->'findings' ELSE '[]'::jsonb END) AS f`;

/** Each value of finding `f` as a row `v(key, value)`. */
export const EACH_VALUE = `CROSS JOIN LATERAL jsonb_each_text(
    CASE WHEN jsonb_typeof(f->'values') = 'object' THEN f->'values' ELSE '{}'::jsonb END
  ) AS v(key, value)`;

const int = z.coerce.number().int();
const overviewRow = z.object({
  calls: int,
  clients: int,
  keys: int,
  first: z.coerce.date().nullable(),
  last: z.coerce.date().nullable(),
});
const countRow = z.object({ name: z.string().nullable(), calls: int });
const chainRow = z.object({
  chain: z.string().nullable(),
  decision: z.string().nullable(),
  calls: int,
});
const codeRow = z.object({ code: z.string(), blocking: int, calls: int });
const flaggedRow = z.object({
  chain: z.string().nullable(),
  value: z.string(),
  calls: int,
  codes: z.array(z.string()),
  last: z.coerce.date(),
});
const dayRow = z.object({ day: z.string(), calls: int });

export interface DataReport {
  days: number;
  overview: z.infer<typeof overviewRow>;
  byStatus: z.infer<typeof countRow>[];
  byCaller: z.infer<typeof countRow>[];
  byChain: z.infer<typeof chainRow>[];
  codes: z.infer<typeof codeRow>[];
  flagged: z.infer<typeof flaggedRow>[];
  userAgents: z.infer<typeof countRow>[];
  origins: z.infer<typeof countRow>[];
  perDay: z.infer<typeof dayRow>[];
}

export async function dataReport(
  q: Queryable,
  days: number,
  now: Date,
  limit = 20,
): Promise<DataReport> {
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw new RangeError("days: 1..3650");
  // One window for every query: the last `days` days up to `now`.
  const since = new Date(now.getTime() - days * 86_400_000).toISOString();
  const until = now.toISOString();
  const w = "at > $1::timestamptz AND at <= $2::timestamptz";
  const run = async <T>(schema: z.ZodType<T>, sql: string, extra: unknown[] = []) =>
    z.array(schema).parse((await q.query(sql, [since, until, ...extra])).rows);

  const [overview] = await run(
    overviewRow,
    `SELECT count(*) AS calls, count(DISTINCT client_ip) AS clients, count(DISTINCT key_id) AS keys,
            min(at) AS first, max(at) AS last
     FROM check_log WHERE ${w}`,
  );
  // Each finding of each verdict as its own row (`f`), within the window.
  const eachFinding = EACH_FINDING;
  const verdictsInWindow =
    "WHERE c.at > $1::timestamptz AND c.at <= $2::timestamptz AND c.status = 200";
  const findings = `${eachFinding} ${verdictsInWindow}`;
  return {
    days,
    overview: overview as DataReport["overview"],
    byStatus: await run(
      countRow,
      `SELECT status::text AS name, count(*) AS calls FROM check_log WHERE ${w}
       GROUP BY status ORDER BY calls DESC`,
    ),
    byCaller: await run(
      countRow,
      `SELECT caller AS name, count(*) AS calls FROM check_log WHERE ${w}
       GROUP BY caller ORDER BY calls DESC`,
    ),
    byChain: await run(
      chainRow,
      `SELECT chain, decision, count(*) AS calls FROM check_log WHERE ${w} AND status = 200
       GROUP BY chain, decision ORDER BY chain, calls DESC`,
    ),
    codes: await run(
      codeRow,
      `SELECT f->>'code' AS code,
              count(*) FILTER (WHERE f->>'blocking' = 'true') AS blocking, count(*) AS calls
       ${findings} AND f->>'code' IS NOT NULL
       GROUP BY f->>'code' ORDER BY calls DESC LIMIT $3`,
      [limit],
    ),
    // The seed of a threat feed: every address a finding named, with the codes that named it.
    flagged: await run(
      flaggedRow,
      `SELECT c.chain, v.value, count(*) AS calls,
              array_agg(DISTINCT f->>'code' ORDER BY f->>'code') AS codes, max(c.at) AS last
       ${eachFinding}
       ${EACH_VALUE}
       ${verdictsInWindow} AND v.key = ANY($3::text[]) AND v.value <> ''
       GROUP BY c.chain, v.value ORDER BY calls DESC, last DESC LIMIT $4`,
      [ADDRESS_VALUE_KEYS, limit],
    ),
    userAgents: await run(
      countRow,
      `SELECT user_agent AS name, count(*) AS calls FROM check_log WHERE ${w}
       GROUP BY user_agent ORDER BY calls DESC LIMIT $3`,
      [limit],
    ),
    origins: await run(
      countRow,
      `SELECT origin AS name, count(*) AS calls FROM check_log WHERE ${w}
       GROUP BY origin ORDER BY calls DESC LIMIT $3`,
      [limit],
    ),
    perDay: await run(
      dayRow,
      `SELECT to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, count(*) AS calls
       FROM check_log WHERE ${w} GROUP BY 1 ORDER BY 1`,
    ),
  };
}
