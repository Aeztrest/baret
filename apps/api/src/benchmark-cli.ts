import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import {
  type BenchDecision,
  type BenchResult,
  benchFileSchema,
  score,
  summarize,
} from "./benchmark.js";

/**
 * Runs the benchmark (TP.23) against an API and prints how each verdict scores.
 *
 *   pnpm --filter @baret/api benchmark [--api <url>] [--only <id prefix>] [--out report.json]
 *                                      [--strict]
 *
 * Chains the API does not serve are skipped. Calls carry the user agent `baret-benchmark`,
 * which the threat feed leaves out, and BARET_BENCHMARK_API_KEY when it is set. `--strict`
 * exits 1 when any verdict is not `correct`. The report feeds `review import`.
 */

const args = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const api = (option("api") ?? "http://localhost:8080").replace(/\/+$/, "");
const only = option("only");
const say = (line = "") => process.stdout.write(`${line}\n`);

const file = benchFileSchema.parse(
  JSON.parse(readFileSync(new URL("../benchmark/cases.json", import.meta.url), "utf8")),
);
const cases = file.cases.filter((c) => !only || c.id.startsWith(only));
const key = process.env.BARET_BENCHMARK_API_KEY?.trim();
const headers: Record<string, string> = {
  "content-type": "application/json",
  "user-agent": "baret-benchmark/1",
  ...(key ? { "x-api-key": key } : {}),
};

// A sleeping free instance can take a minute to answer the first call.
const served = await fetch(`${api}/v1/chains`, { headers, signal: AbortSignal.timeout(120_000) })
  .then((r) => r.json() as Promise<{ chains: { chain: string }[] }>)
  .then((b) => new Set(b.chains.map((c) => c.chain)));

const results: BenchResult[] = [];
for (const c of cases) {
  const base = {
    id: c.id,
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
  const res = await fetch(`${api}/v1/analyze`, {
    method: "POST",
    headers,
    body: JSON.stringify(c.body),
    signal: AbortSignal.timeout(90_000),
  }).catch(() => null);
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

const report = { api, at: new Date().toISOString(), summary: t, results };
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
      ...(rows.length
        ? ["| case | got | expected | label | problems |", "|---|---|---|---|---|", ...rows]
        : ["Every verdict was correct."]),
      "",
    ].join("\n"),
  );
}
if (args.includes("--strict") && results.some((r) => r.label !== null && r.label !== "correct"))
  process.exitCode = 1;
