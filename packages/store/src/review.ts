import { z } from "zod";
import type { Queryable } from "./sql.js";

/**
 * Reviewing the check log (TP.22): reading logged checks back, recording whether each verdict
 * was right, and counting how often it was. Rows leave without the client's IP, user agent or
 * key: a review needs what was asked and what Baret answered, not who asked.
 */
export const REVIEW_LABELS = [
  "correct",
  /** Baret warned or blocked something that was fine. */
  "false_positive",
  /** Baret passed (or under-rated) something that was harmful. */
  "false_negative",
  /** The decision was right, a finding or its explanation was not. */
  "wrong_reason",
  "unclear",
] as const;
export type ReviewLabel = (typeof REVIEW_LABELS)[number];
export const DECISIONS = ["safe", "caution", "blocked"] as const;
export type Decision = (typeof DECISIONS)[number];

export interface ReviewQuery {
  days: number;
  now: Date;
  chain?: string;
  decision?: Decision;
  /** Only checks with no review yet. */
  unreviewed?: boolean;
  /** Leave out the owner's own calls (Baret's tests). */
  excludeOwner?: boolean;
  limit: number;
}

const int = z.coerce.number().int();
const checkRow = z.object({
  request_id: z.string(),
  at: z.coerce.date(),
  caller: z.string(),
  status: int,
  chain: z.string().nullable(),
  decision: z.string().nullable(),
  engine_version: z.string(),
  request: z.unknown(),
  response: z.unknown(),
  label: z.string().nullable(),
  expected: z.string().nullable(),
  note: z.string().nullable(),
  reviewed_at: z.coerce.date().nullable(),
});

export interface LoggedCheck {
  requestId: string;
  at: string;
  caller: string;
  status: number;
  chain: string | null;
  decision: string | null;
  engineVersion: string;
  request: unknown;
  response: unknown;
  review: { label: string; expected: string | null; note: string | null; at: string } | null;
}

export const MAX_REVIEW_DAYS = 365;

function checkWindow(days: number) {
  if (!Number.isInteger(days) || days < 1 || days > MAX_REVIEW_DAYS) {
    throw new RangeError(`days: 1..${MAX_REVIEW_DAYS}`);
  }
}

/** Logged checks, newest first, with their review when there is one. */
export async function loggedChecks(q: Queryable, query: ReviewQuery): Promise<LoggedCheck[]> {
  checkWindow(query.days);
  const since = new Date(query.now.getTime() - query.days * 86_400_000);
  const { rows } = await q.query(
    `SELECT c.request_id, c.at, c.caller, c.status, c.chain, c.decision, c.engine_version,
            c.request, c.response, r.label, r.expected, r.note, r.reviewed_at
     FROM check_log c LEFT JOIN check_review r ON r.request_id = c.request_id
     WHERE c.at > $1::timestamptz AND c.at <= $2::timestamptz
       AND ($3::text IS NULL OR c.chain = $3::text)
       AND ($4::text IS NULL OR c.decision = $4::text)
       AND (NOT $5::boolean OR r.request_id IS NULL)
       AND (NOT $6::boolean OR c.caller <> 'owner')
     ORDER BY c.at DESC, c.id DESC
     LIMIT $7`,
    [
      since.toISOString(),
      query.now.toISOString(),
      query.chain ?? null,
      query.decision ?? null,
      query.unreviewed ?? false,
      query.excludeOwner ?? false,
      query.limit,
    ],
  );
  return z
    .array(checkRow)
    .parse(rows)
    .map((r) => ({
      requestId: r.request_id,
      at: r.at.toISOString(),
      caller: r.caller,
      status: r.status,
      chain: r.chain,
      decision: r.decision,
      engineVersion: r.engine_version,
      request: r.request,
      response: r.response,
      review:
        r.label && r.reviewed_at
          ? { label: r.label, expected: r.expected, note: r.note, at: r.reviewed_at.toISOString() }
          : null,
    }));
}

export interface ReviewInput {
  requestId: string;
  label: ReviewLabel;
  expected?: Decision | null;
  note?: string | null;
}

/** Records a review; false when no logged check has this request id. Replaces an older one. */
export async function reviewCheck(q: Queryable, r: ReviewInput): Promise<boolean> {
  const { rows } = await q.query(
    `INSERT INTO check_review (request_id, label, expected, note)
     SELECT $1, $2, $3, $4 WHERE EXISTS (SELECT 1 FROM check_log WHERE request_id = $1)
     ON CONFLICT (request_id) DO UPDATE
       SET label = EXCLUDED.label, expected = EXCLUDED.expected, note = EXCLUDED.note,
           reviewed_at = now()
     RETURNING request_id`,
    [r.requestId, r.label, r.expected ?? null, r.note ?? null],
  );
  return rows.length > 0;
}

const statRow = z.object({ decision: z.string().nullable(), label: z.string(), n: int });
const codeRow = z.object({ code: z.string(), label: z.string(), n: int });
const totalsRow = z.object({ verdicts: int, reviewed: int });

export interface ReviewStats {
  since: string;
  until: string;
  /** Verdicts (status 200) in the window, and how many of them are reviewed. */
  verdicts: number;
  reviewed: number;
  /** Reviewed verdicts whose label is `correct`, of those reviewed (null: none reviewed). */
  accuracy: number | null;
  byDecision: { decision: string | null; label: string; n: number }[];
  /** For each finding code, how its reviewed verdicts were labelled. */
  byCode: { code: string; label: string; n: number }[];
}

/** How the reviewed verdicts of a window were labelled. Owner calls are counted too. */
export async function reviewStats(
  q: Queryable,
  window: { days: number; now: Date },
): Promise<ReviewStats> {
  checkWindow(window.days);
  const since = new Date(window.now.getTime() - window.days * 86_400_000);
  const params = [since.toISOString(), window.now.toISOString()];
  const base = `FROM check_log c JOIN check_review r ON r.request_id = c.request_id
     WHERE c.status = 200 AND c.at > $1::timestamptz AND c.at <= $2::timestamptz`;
  const [byDecision, byCode, totals] = await Promise.all([
    q.query(
      `SELECT c.decision, r.label, count(DISTINCT c.request_id) AS n ${base}
       GROUP BY 1, 2 ORDER BY 1, 2`,
      params,
    ),
    q.query(
      `SELECT f->>'code' AS code, r.label, count(DISTINCT c.request_id) AS n
       FROM check_log c JOIN check_review r ON r.request_id = c.request_id
       CROSS JOIN LATERAL jsonb_array_elements(
         CASE WHEN jsonb_typeof(c.response->'findings') = 'array'
              THEN c.response->'findings' ELSE '[]'::jsonb END) AS f
       WHERE c.status = 200 AND c.at > $1::timestamptz AND c.at <= $2::timestamptz
       GROUP BY 1, 2 ORDER BY 1, 2`,
      params,
    ),
    q.query(
      `SELECT count(DISTINCT c.request_id) AS verdicts,
              count(DISTINCT r.request_id) AS reviewed
       FROM check_log c LEFT JOIN check_review r ON r.request_id = c.request_id
       WHERE c.status = 200 AND c.at > $1::timestamptz AND c.at <= $2::timestamptz`,
      params,
    ),
  ]);
  const decisions = z.array(statRow).parse(byDecision.rows);
  const t = z.array(totalsRow).parse(totals.rows)[0] ?? { verdicts: 0, reviewed: 0 };
  const correct = decisions.filter((d) => d.label === "correct").reduce((a, d) => a + d.n, 0);
  return {
    since: since.toISOString(),
    until: window.now.toISOString(),
    verdicts: t.verdicts,
    reviewed: t.reviewed,
    accuracy: t.reviewed === 0 ? null : correct / t.reviewed,
    byDecision: decisions,
    byCode: z.array(codeRow).parse(byCode.rows),
  };
}
