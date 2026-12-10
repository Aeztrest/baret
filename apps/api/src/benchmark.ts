import { createHash } from "node:crypto";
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
    /**
     * Where the case comes from (TB.15): the transaction it replays, the block it was
     * labelled at, a public write-up of the incident. Optional for the hand-built cases.
     */
    source: z
      .object({
        txHash: z.string().min(1).optional(),
        block: z.string().regex(/^\d+$/).optional(),
        incident: z.url().optional(),
      })
      .strict()
      .optional(),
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

/** `public`: in this repository. `held-out`: kept out of it, so no one can tune to it. */
export type BenchSplit = "public" | "held-out";

export interface BenchResult {
  id: string;
  split: BenchSplit;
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

/** Keys sorted at every level, so the same cases give the same text whatever their order. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(v);
}

/**
 * The fingerprint of a case set (TB.15): sha256 of the cases, sorted by id, in canonical
 * JSON. A published result names it, so anyone can check which cases it was measured on.
 */
export function casesHash(cases: readonly BenchCase[]): string {
  const sorted = [...cases].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return `sha256:${createHash("sha256").update(canonical(sorted)).digest("hex")}`;
}

export type DecisionCounts = Record<BenchDecision, number>;
/** Rows: what the case is. Columns: what Baret answered. Only results with a verdict. */
export type ConfusionMatrix = Record<"benign" | "harmful", DecisionCounts>;

/** Three-way: `caution` is its own column, never folded into either side (TB.15). */
export function confusion(results: readonly BenchResult[]): ConfusionMatrix {
  const row = (kind: "benign" | "harmful"): DecisionCounts => {
    const rs = results.filter((r) => r.kind === kind);
    return {
      safe: rs.filter((r) => r.decision === "safe").length,
      caution: rs.filter((r) => r.decision === "caution").length,
      blocked: rs.filter((r) => r.decision === "blocked").length,
    };
  };
  return { benign: row("benign"), harmful: row("harmful") };
}

export interface Rate {
  k: number;
  n: number;
  /** k / n; null when n is 0. */
  rate: number | null;
  /** 95% Wilson score interval: honest at small n, where k / n alone claims too much. */
  low: number | null;
  high: number | null;
}

export function wilson(k: number, n: number): Rate {
  if (n === 0) return { k, n, rate: null, low: null, high: null };
  const z = 1.959964;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return { k, n, rate: p, low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

/**
 * The rates Baret Bench publishes. Harmful: blocked, flagged (caution or blocked), missed
 * (safe). Benign: blocked (the costly false positive), flagged (any warning).
 */
export function rates(m: ConfusionMatrix) {
  const h = m.harmful.safe + m.harmful.caution + m.harmful.blocked;
  const b = m.benign.safe + m.benign.caution + m.benign.blocked;
  return {
    harmfulBlocked: wilson(m.harmful.blocked, h),
    harmfulFlagged: wilson(m.harmful.caution + m.harmful.blocked, h),
    harmfulMissed: wilson(m.harmful.safe, h),
    benignBlocked: wilson(m.benign.blocked, b),
    benignFlagged: wilson(m.benign.caution + m.benign.blocked, b),
  };
}
