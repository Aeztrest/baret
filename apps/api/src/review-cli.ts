import { readFileSync } from "node:fs";
import {
  DECISIONS,
  type Decision,
  type LoggedCheck,
  openStore,
  REVIEW_LABELS,
  type ReviewLabel,
} from "@baret/store";

/**
 * The owner's review of the check log (TP.22): read logged checks back, record whether each
 * verdict was right, count how often it was, and send logged requests to an API again to see
 * what a newer engine answers. Reads the database in DATABASE_URL (apps/api/.env).
 *
 *   pnpm --filter @baret/api review list [days] [--unreviewed] [--chain c] [--decision d]
 *                                           [--no-owner] [--limit n] [--full]
 *   pnpm --filter @baret/api review mark <requestId> <label> [--expect d] [--note "..."]
 *   pnpm --filter @baret/api review stats [days]
 *   pnpm --filter @baret/api review replay [days] --api <url> [--limit n]
 *   pnpm --filter @baret/api review import <benchmark report.json>
 *
 * Labels: correct, false_positive, false_negative, wrong_reason, unclear.
 * It never migrates: the deployed API owns the schema, and a schema newer than the API's
 * turns the API's store off (ADR-0017). Nothing printed names the caller (no IP, no agent).
 */

const say = (line = "") => process.stdout.write(`${line}\n`);
const fail = (msg: string): never => {
  process.stderr.write(`${msg}\n`);
  process.exit(2);
};
const [command, ...rest] = process.argv.slice(2);
const flag = (name: string) => rest.includes(`--${name}`);
const option = (name: string) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};
const positional = rest.filter((a, i) => !a.startsWith("--") && !rest[i - 1]?.startsWith("--"));
const days = (at: number, fallback: number) => {
  const n = Number(positional[at] ?? fallback);
  return Number.isInteger(n) && n > 0 ? n : fail("days must be a positive integer");
};
const decisionOf = (v: string | undefined): Decision | undefined =>
  v === undefined
    ? undefined
    : (DECISIONS as readonly string[]).includes(v)
      ? (v as Decision)
      : fail(`decision: ${DECISIONS.join(" | ")}`);

const url = process.env.DATABASE_URL?.trim();
if (!url) fail("DATABASE_URL is not set (apps/api/.env)");

type Finding = { code: string; values?: unknown; details?: unknown };
const findingsOf = (response: unknown): Finding[] => {
  const f = (response as { findings?: unknown } | null)?.findings;
  return Array.isArray(f) ? (f as Finding[]) : [];
};

/** What a reviewer needs: the request, the decision, each finding with its values. */
function compact(c: LoggedCheck) {
  const r = c.response as { error?: unknown; sources?: unknown; meta?: unknown } | null;
  return {
    requestId: c.requestId,
    at: c.at,
    caller: c.caller,
    status: c.status,
    chain: c.chain,
    decision: c.decision,
    engineVersion: c.engineVersion,
    request: c.request,
    findings: findingsOf(c.response).map((f) => ({
      code: f.code,
      values: f.values,
      details: f.details,
    })),
    sources: r?.sources,
    error: r?.error,
    review: c.review,
  };
}

const store = openStore({ url: url as string, timeoutMs: 20_000, maxConnections: 1 });
try {
  if (command === "list") {
    const checks = await store.loggedChecks({
      days: days(0, 7),
      now: new Date(),
      ...(option("chain") ? { chain: option("chain") as string } : {}),
      ...(option("decision") ? { decision: decisionOf(option("decision")) as Decision } : {}),
      unreviewed: flag("unreviewed"),
      excludeOwner: flag("no-owner"),
      limit: Number(option("limit") ?? 100),
    });
    for (const c of checks) say(JSON.stringify(flag("full") ? c : compact(c)));
  } else if (command === "mark") {
    const [requestId, label] = positional;
    if (!requestId || !label)
      fail("usage: review mark <requestId> <label> [--expect d] [--note text]");
    if (!(REVIEW_LABELS as readonly string[]).includes(label as string)) {
      fail(`label: ${REVIEW_LABELS.join(" | ")}`);
    }
    const ok = await store.reviewCheck({
      requestId: requestId as string,
      label: label as ReviewLabel,
      expected: decisionOf(option("expect")) ?? null,
      note: option("note") ?? null,
    });
    if (!ok) fail(`no logged check has request id ${requestId}`);
    say(`reviewed ${requestId}: ${label}`);
  } else if (command === "stats") {
    const s = await store.reviewStats(days(0, 30));
    const pct = s.accuracy === null ? "n/a" : `${Math.round(s.accuracy * 1000) / 10}%`;
    say(
      `Reviewed ${s.reviewed} of ${s.verdicts} verdicts since ${s.since.slice(0, 10)}; correct ${pct}`,
    );
    say("By decision and label");
    for (const d of s.byDecision)
      say(`  ${String(d.n).padStart(6)}  ${(d.decision ?? "-").padEnd(8)} ${d.label}`);
    say("By finding code and label");
    for (const c of s.byCode) say(`  ${String(c.n).padStart(6)}  ${c.code.padEnd(36)} ${c.label}`);
  } else if (command === "replay") {
    const api = option("api")?.replace(/\/+$/, "") ?? fail("replay needs --api <url>");
    const checks = (
      await store.loggedChecks({
        days: days(0, 7),
        now: new Date(),
        limit: Number(option("limit") ?? 100),
      })
    ).filter((c) => c.status === 200 && c.request !== null);
    // The owner's key marks these calls as Baret's own: they stay out of the threat feed.
    const key = process.env.BARET_REPLAY_API_KEY?.trim();
    let changed = 0;
    for (const c of checks) {
      const res = await fetch(`${api}/v1/analyze`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": "baret-review-replay",
          ...(key ? { "x-api-key": key } : {}),
        },
        body: JSON.stringify(c.request),
        signal: AbortSignal.timeout(60_000),
      }).catch(() => null);
      const body = res
        ? ((await res.json().catch(() => null)) as { decision?: string } | null)
        : null;
      const now = body?.decision ?? `HTTP ${res?.status ?? "-"}`;
      const before = findingsOf(c.response)
        .map((f) => f.code)
        .sort()
        .join(",");
      const after = findingsOf(body)
        .map((f) => f.code)
        .sort()
        .join(",");
      const same = now === c.decision && before === after;
      if (!same) changed++;
      say(
        `${same ? "same   " : "CHANGED"} ${c.requestId}  ${c.decision} -> ${now}` +
          (same ? "" : `  [${before}] -> [${after}]`) +
          (c.review
            ? `  (reviewed ${c.review.label}${c.review.expected ? `, expected ${c.review.expected}` : ""})`
            : ""),
      );
    }
    say(
      `${checks.length - changed} of ${checks.length} unchanged (chain state may have moved since)`,
    );
  } else if (command === "import") {
    // A benchmark report (src/benchmark-cli.ts --out): each verdict already scored against
    // the answer its case expects, so it is recorded as a review of that logged check.
    const path = positional[0] ?? fail("usage: review import <benchmark report.json>");
    const report = JSON.parse(readFileSync(path as string, "utf8")) as {
      results: {
        id: string;
        title: string;
        requestId: string | null;
        decision: Decision | null;
        expected: Decision[];
        label: ReviewLabel | null;
        problems: string[];
      }[];
    };
    const order: Decision[] = ["safe", "caution", "blocked"];
    let recorded = 0;
    let unknown = 0;
    for (const r of report.results) {
      if (!r.requestId || !r.label || !r.decision) continue;
      const allowed = order.filter((d) => r.expected.includes(d));
      // The decision it should have been: the nearest one the case allows.
      const expected =
        r.label === "false_positive"
          ? allowed.at(-1)
          : r.label === "false_negative"
            ? allowed[0]
            : r.decision;
      const ok = await store.reviewCheck({
        requestId: r.requestId,
        label: r.label,
        expected: expected ?? null,
        note: `benchmark ${r.id}: ${r.title}${r.problems.length ? ` (${r.problems.join("; ")})` : ""}`,
      });
      if (ok) recorded++;
      else unknown++;
    }
    say(`recorded ${recorded} reviews; ${unknown} results had no logged check in this database`);
  } else {
    fail("usage: review list | mark | stats | replay | import (see the top of src/review-cli.ts)");
  }
} catch (err) {
  const msg = err instanceof Error ? err.message : String(err);
  process.stderr.write(
    msg.includes("check_review")
      ? "the database has no check_review table yet: deploy the API with migration 10 first\n"
      : `${msg}\n`,
  );
  process.exitCode = 1;
} finally {
  await store.close();
}
