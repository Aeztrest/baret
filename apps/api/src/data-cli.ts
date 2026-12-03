/**
 * The owner's data report (TP.6): what the check log holds. Reads the database in
 * DATABASE_URL (apps/api/.env); the API does not need to run.
 *
 *   pnpm --filter @baret/api data [days]          text, default 30 days
 *   pnpm --filter @baret/api data [days] --json   the same as JSON
 *
 * Counts only: no client IP is printed. Safe to run with `!` in a chat session.
 */
import { type DataReport, openStore } from "@baret/store";

const say = (line = "") => process.stdout.write(`${line}\n`);
const args = process.argv.slice(2);
const json = args.includes("--json");
const days = Number(args.find((a) => !a.startsWith("--")) ?? 30);
const url = process.env.DATABASE_URL?.trim();
if (!url) {
  process.stderr.write("DATABASE_URL is not set (apps/api/.env)\n");
  process.exit(1);
}

const pct = (n: number, of: number) => (of === 0 ? "0%" : `${Math.round((n / of) * 100)}%`);
const table = (rows: { name: string | null; calls: number }[], total: number) => {
  for (const r of rows)
    say(
      `  ${String(r.calls).padStart(7)}  ${pct(r.calls, total).padStart(4)}  ${r.name ?? "(none)"}`,
    );
};

function print(r: DataReport) {
  const o = r.overview;
  say(`Baret check log — last ${r.days} days`);
  say(`  ${o.calls} calls from ${o.clients} distinct clients and ${o.keys} managed keys`);
  if (o.first && o.last) say(`  first ${o.first.toISOString()}  last ${o.last.toISOString()}`);
  say();
  say("By HTTP status");
  table(r.byStatus, o.calls);
  say("By caller");
  table(r.byCaller, o.calls);
  say("Verdicts by chain and decision");
  for (const c of r.byChain)
    say(`  ${String(c.calls).padStart(7)}  ${c.chain ?? "(none)"}  ${c.decision ?? "-"}`);
  say("Finding codes (calls, of which blocking)");
  for (const c of r.codes)
    say(`  ${String(c.calls).padStart(7)}  ${String(c.blocking).padStart(5)}  ${c.code}`);
  say("Addresses named by findings (the threat feed's seed)");
  if (r.flagged.length === 0) say("  none yet");
  for (const f of r.flagged) {
    say(
      `  ${String(f.calls).padStart(7)}  ${f.chain ?? "(none)"}  ${f.value}  ${f.codes.join(", ")}`,
    );
  }
  say("User agents");
  table(r.userAgents, o.calls);
  say("Origins");
  table(r.origins, o.calls);
  say("Per day");
  for (const d of r.perDay) say(`  ${d.day}  ${d.calls}`);
}

const store = openStore({ url, timeoutMs: 20_000 });
try {
  // No migrate here: the deployed API owns the schema, and a schema newer than the API's
  // turns the API's store off (ADR-0017).
  const report = await store.dataReport(days);
  if (json) say(JSON.stringify(report, null, 2));
  else print(report);
} catch (err) {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
} finally {
  await store.close();
}
