#!/usr/bin/env node
/**
 * Writes src/benchmark/summary.json and cases.json from a benchmark report (docs/architecture/benchmark.md):
 *   gh run download <run id> -n benchmark-report -D /tmp/bench
 *   node apps/web/scripts/benchmark-data.mjs /tmp/bench/benchmark.json
 * Only a full run of the public set is accepted: a partial one is not a result.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const file = process.argv[2];
if (!file) throw new Error("usage: benchmark-data.mjs <benchmark.json>");
const report = JSON.parse(readFileSync(file, "utf8"));
const set = report.bench.find((b) => b.split === "public");
if (report.only !== null || !set) throw new Error("not a full run of the public set");
const KEEP = ["id", "chain", "kind", "title", "expected", "decision", "codes", "label"];
const cases = report.results
  .filter((r) => r.split === "public")
  .map((r) => Object.fromEntries(KEEP.map((k) => [k, r[k]])));
const summary = {
  api: report.api,
  at: report.at,
  total: cases.length,
  asExpected: cases.filter((c) => c.label === "correct").length,
  fingerprint: set.fingerprint,
  matrix: set.matrix,
  rates: set.rates,
};
const dir = join(import.meta.dirname, "../src/benchmark");
writeFileSync(join(dir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
writeFileSync(join(dir, "cases.json"), `${JSON.stringify(cases, null, 2)}\n`);
console.log(`${cases.length} cases from ${report.at}`);
