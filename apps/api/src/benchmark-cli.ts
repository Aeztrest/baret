import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import {
  type BenchCase,
  type BenchDecision,
  type BenchResult,
  type BenchSplit,
  benchFileSchema,
  type ConfusionMatrix,
  casesHash,
  confusion,
  type Rate,
  rates,
  score,
  summarize,
} from "./benchmark.js";

/**
 * Runs the benchmark (TP.23) against an API and prints how each verdict scores.
 *
 *   pnpm --filter @baret/api benchmark [--api <url>] [--only <id prefix>] [--out report.json]
 *                                      [--held-out <file>]... [--strict]
 *
 * Chains the API does not serve are skipped. Calls carry the user agent `baret-benchmark`,
 * which the threat feed leaves out, and BARET_BENCHMARK_API_KEY when it is set. `--strict`
 * exits 1 when any verdict is not `correct`. `--held-out` adds a case file kept out of the
 * repository (TB.15, docs/architecture/benchmark.md); its results are counted apart. The
 * report names each case set's fingerprint and holds the three-way confusion matrix. The
 * report feeds `review import`.
 */

const args = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const api = (option("api") ?? "http://localhost:8080").replace(/\/+$/, "");
const only = option("only");
const say = (line = "") => process.stdout.write(`${line}\n`);

const load = (path: string | URL) =>
  benchFileSchema.parse(JSON.parse(readFileSync(path, "utf8"))).cases;
const sets: { split: BenchSplit; cases: BenchCase[] }[] = [
  { split: "public", cases: load(new URL("../benchmark/cases.json", import.meta.url)) },
];
const heldOut = args.flatMap((a, i) => (a === "--held-out" && args[i + 1] ? [args[i + 1]] : []));
if (heldOut.length)
  sets.push({ split: "held-out", cases: heldOut.flatMap((path) => load(path as string)) });
const seen = new Set<string>();
for (const c of sets.flatMap((x) => x.cases)) {
  if (seen.has(c.id)) throw new Error(`case id ${c.id} is in more than one case file`);
  seen.add(c.id);
}
const fingerprints = Object.fromEntries(sets.map((x) => [x.split, casesHash(x.cases)]));
const cases = sets
  .flatMap((x) => x.cases.map((c) => ({ ...c, split: x.split })))
  .filter((c) => !only || c.id.startsWith(only));
const key = process.env.BARET_BENCHMARK_API_KEY?.trim();
const headers: Record<string, string> = {
  "content-type": "application/json",
  "user-agent": "baret-benchmark/1",
  ...(key ? { "x-api-key": key } : {}),
};

/** Without a key, production answers 20 checks a minute: wait as long as it asks, then go on. */
async function ask(body: unknown): Promise<Response> {
  for (let waits = 0; ; waits++) {
    const res = await fetch(`${api}/v1/analyze`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
    if (res.status !== 429 || waits === 3) return res;
    const seconds = Number(res.headers.get("retry-after")) || 60;
    await new Promise((resolve) => setTimeout(resolve, Math.min(seconds, 60) * 1000 + 500));
  }
}

// Readiness lists the chains without a key. A sleeping free instance can take a minute.
const served = await fetch(`${api}/health/ready`, { headers, signal: AbortSignal.timeout(120_000) })
  .then((r) => r.json() as Promise<{ chains: { chain: string }[] }>)
  .then((b) => new Set(b.chains.map((c) => c.chain)));

const results: BenchResult[] = [];
for (const c of cases) {
  const base = {
    id: c.id,
    split: c.split,
    chain: c.chain,
    kind: c.kind,
    title: c.title,
    expected: c.expect.decision,
  };
  if (!served.has(c.chain)) {
    results.push({
      ...base,
      requestId: null,
      status: null,
      decision: null,
      codes: [],
      label: null,
      problems: ["chain not served"],
    });
    continue;
  }
  const res = await ask(c.body).catch(() => null);
  const body = res
    ? ((await res.json().catch(() => null)) as {
        decision?: BenchDecision;
        findings?: { code: string }[];
        error?: { code?: string; message?: string };
      } | null)
    : null;
  const requestId = res?.headers.get("x-request-id") ?? null;
  if (res?.status !== 200 || !body?.decision) {
    const why = body?.error ? `${body.error.code}: ${body.error.message}` : "no answer";
    results.push({
      ...base,
      requestId,
      status: res?.status ?? null,
      decision: null,
      codes: [],
      label: null,
      problems: [why],
    });
    continue;
  }
  const codes = (body.findings ?? []).map((f) => f.code);
  const s = score(c, body.decision, codes);
  results.push({ ...base, requestId, status: 200, decision: body.decision, codes, ...s });
}

const mark = (r: BenchResult) =>
  r.label === "correct"
    ? "ok  "
    : r.label === null
      ? r.status === null && r.problems[0] === "chain not served"
        ? "skip"
        : "ERR "
      : "MISS";
for (const r of results) {
  say(
    `${mark(r)} ${r.id.padEnd(40)} ${(r.decision ?? "-").padEnd(8)} ${r.label ?? ""}${r.problems.length && r.label !== "correct" ? `  — ${r.problems.join("; ")}` : ""}`,
  );
}
const t = summarize(results);
const line = (name: string, x: typeof t.all) =>
  `${name}: ${x.correct}/${x.verdicts} correct (false positive ${x.falsePositive}, false negative ${x.falseNegative}, wrong reason ${x.wrongReason}; ${x.cases - x.verdicts} without a verdict)`;
say();
say(line("all", t.all));
say(line("benign", t.benign));
say(line("harmful", t.harmful));

const pct = (x: number | null) => (x === null ? "-" : `${(x * 100).toFixed(1)}%`);
const rateLine = (name: string, r: Rate) =>
  `${name}: ${r.k}/${r.n} ${pct(r.rate)} (95% ${pct(r.low)}–${pct(r.high)})`;
const matrixLines = (m: ConfusionMatrix) => [
  "| | safe | caution | blocked |",
  "|---|---|---|---|",
  `| benign | ${m.benign.safe} | ${m.benign.caution} | ${m.benign.blocked} |`,
  `| harmful | ${m.harmful.safe} | ${m.harmful.caution} | ${m.harmful.blocked} |`,
];
const splits = (["public", "held-out"] as const).filter((x) => x in fingerprints);
const bench = splits.map((split) => {
  const rs = results.filter((r) => r.split === split && r.label !== null);
  const matrix = confusion(rs);
  return { split, fingerprint: fingerprints[split], matrix, rates: rates(matrix) };
});
const rateLines = (r: ReturnType<typeof rates>) => [
  rateLine("harmful blocked", r.harmfulBlocked),
  rateLine("harmful flagged (caution or blocked)", r.harmfulFlagged),
  rateLine("harmful missed (safe)", r.harmfulMissed),
  rateLine("benign blocked", r.benignBlocked),
  rateLine("benign flagged (caution or blocked)", r.benignFlagged),
];
for (const b of bench) {
  say();
  say(`${b.split} cases ${b.fingerprint}${only ? ` (only ${only}*)` : ""}`);
  for (const l of matrixLines(b.matrix)) say(l);
  for (const l of rateLines(b.rates)) say(l);
}

const report = {
  api,
  at: new Date().toISOString(),
  only: only ?? null,
  summary: t,
  bench,
  results,
};
const out = option("out");
if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = results
    .filter((r) => r.label !== "correct")
    .map(
      (r) =>
        `| \`${r.id}\` | ${r.decision ?? "-"} | ${r.expected.join(" / ")} | ${r.label ?? "no verdict"} | ${r.problems.join("; ")} |`,
    );
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    [
      `### Benchmark against ${api}`,
      "",
      line("all", t.all),
      "",
      line("benign", t.benign),
      "",
      line("harmful", t.harmful),
      "",
      ...bench.flatMap((b) => [
        `**${b.split}** \`${b.fingerprint}\``,
        "",
        ...matrixLines(b.matrix),
        "",
        ...rateLines(b.rates).map((l) => `- ${l}`),
        "",
      ]),
      ...(rows.length
        ? ["| case | got | expected | label | problems |", "|---|---|---|---|---|", ...rows]
        : ["Every verdict was correct."]),
      "",
    ].join("\n"),
  );
}
if (args.includes("--strict") && results.some((r) => r.label !== null && r.label !== "correct"))
  process.exitCode = 1;
