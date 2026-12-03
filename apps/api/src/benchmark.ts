import { z } from "zod";

/**
 * The benchmark (TP.23): real transactions, each with the answer a person expects, sent
 * through an API so its verdicts can be scored. Cases live in apps/api/benchmark/cases.json.
 * Pure functions here; the command is src/benchmark-cli.ts.
 */
const DECISION = z.enum(["safe", "caution", "blocked"]);
export type BenchDecision = z.infer<typeof DECISION>;

export const benchCaseSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    chain: z.string(),
    kind: z.enum(["benign", "harmful"]),
    title: z.string().min(1),
    /** Why a person expects this answer. */
    why: z.string().min(1),
    expect: z
      .object({
        /** Any of these decisions is right; more than one only where judgement differs. */
        decision: z.array(DECISION).min(1),
        /** Codes the verdict must name. */
        codes: z.array(z.string()).optional(),
        /** Codes the verdict must not name. */
        notCodes: z.array(z.string()).optional(),
      })
      .strict(),
    /** A POST /v1/analyze body, on `chain`. */
    body: z.object({ chain: z.string() }).loose(),
  })
  .strict()
  .refine((c) => c.body.chain === c.chain, { message: "body.chain must equal chain" });
export type BenchCase = z.infer<typeof benchCaseSchema>;

export const benchFileSchema = z.object({
  $comment: z.string().optional(),
  cases: z.array(benchCaseSchema),
});

/** The review labels a benchmark result maps to (packages/store REVIEW_LABELS). */
export type BenchLabel = "correct" | "false_positive" | "false_negative" | "wrong_reason";

export interface BenchResult {
  id: string;
  chain: string;
  kind: "benign" | "harmful";
  title: string;
  /** The API's request id: the check log's row (`review mark`, `review import`). */
  requestId: string | null;
  status: number | null;
  decision: BenchDecision | null;
  codes: string[];
  expected: BenchDecision[];
  /** Null when there was no verdict (an error answer, a timeout, a skipped chain). */
  label: BenchLabel | null;
  problems: string[];
}

const RANK: Record<BenchDecision, number> = { safe: 0, caution: 1, blocked: 2 };

/**
 * Scores one verdict. Stricter than expected is a false positive, laxer a false negative;
 * the right decision with a missing or forbidden code is a wrong reason.
 */
export function score(
  c: BenchCase,
  decision: BenchDecision,
  codes: readonly string[],
): { label: BenchLabel; problems: string[] } {
  const problems: string[] = [];
  const missing = (c.expect.codes ?? []).filter((x) => !codes.includes(x));
  const forbidden = (c.expect.notCodes ?? []).filter((x) => codes.includes(x));
  if (missing.length) problems.push(`missing ${missing.join(", ")}`);
  if (forbidden.length) problems.push(`should not name ${forbidden.join(", ")}`);
  if (c.expect.decision.includes(decision)) {
    return { label: problems.length ? "wrong_reason" : "correct", problems };
  }
  const ranks = c.expect.decision.map((d) => RANK[d]);
  problems.unshift(`${decision}, expected ${c.expect.decision.join(" or ")}`);
  return {
    label: RANK[decision] > Math.max(...ranks) ? "false_positive" : "false_negative",
    problems,
  };
}

/** Totals by label, overall and per kind. */
export function summarize(results: readonly BenchResult[]) {
  const count = (rs: readonly BenchResult[]) => ({
    cases: rs.length,
    verdicts: rs.filter((r) => r.label !== null).length,
    correct: rs.filter((r) => r.label === "correct").length,
    falsePositive: rs.filter((r) => r.label === "false_positive").length,
    falseNegative: rs.filter((r) => r.label === "false_negative").length,
    wrongReason: rs.filter((r) => r.label === "wrong_reason").length,
  });
  return {
    all: count(results),
    benign: count(results.filter((r) => r.kind === "benign")),
    harmful: count(results.filter((r) => r.kind === "harmful")),
  };
}
