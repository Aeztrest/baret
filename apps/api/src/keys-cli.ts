/**
 * The owner's API key tool (TP.3). Talks to the database in DATABASE_URL directly; the API
 * does not need to run.
 *
 *   pnpm --filter @baret/api keys create "<who it is for>"   prints the key once
 *   pnpm --filter @baret/api keys list
 *   pnpm --filter @baret/api keys revoke <id or prefix>
 *   pnpm --filter @baret/api keys usage [id or prefix] [days]   checks per key (default 30 days)
 *
 * Against Render, use the database's external URL with `?sslmode=verify-full` (the internal URL
 * only resolves inside Render).
 */
import { openStore } from "@baret/store";

const say = (line: string) => process.stdout.write(`${line}\n`);
const fail = (line: string) => process.stderr.write(`${line}\n`);

const [command, arg] = process.argv.slice(2);
const url = process.env.DATABASE_URL?.trim();
if (!url) {
  fail("DATABASE_URL is not set");
  process.exit(1);
}

const store = openStore({ url, timeoutMs: 10_000 });
try {
  // Safe on a live database: the same migrations the API applies at start-up, under its lock.
  await store.migrate();
  if (command === "create" && arg) {
    const { key, row } = await store.createApiKey(arg);
    say(`created ${row.prefix} for "${row.label}" (id ${row.id})`);
    say(`key (shown once, give it to the customer): ${key}`);
  } else if (command === "list") {
    for (const k of await store.listApiKeys()) {
      const state = k.revoked_at ? `revoked ${k.revoked_at.toISOString()}` : "live";
      say(`${k.prefix}  ${k.id}  ${k.created_at.toISOString()}  ${state}  ${k.label}`);
    }
  } else if (command === "revoke" && arg) {
    const revoked = await store.revokeApiKey(arg);
    say(revoked.length === 0 ? `no live key matches ${arg}` : `revoked ${revoked[0]?.prefix}`);
  } else if (command === "usage") {
    const days = process.argv[4] ? Number(process.argv[4]) : 30;
    const keys = (await store.listApiKeys()).filter(
      (k) => arg === undefined || k.id === arg || k.prefix === arg,
    );
    if (keys.length === 0) say(`no key matches ${arg}`);
    for (const k of keys) {
      const rows = await store.usageOf(k.id, days);
      const total = rows.reduce((sum, r) => sum + r.checks, 0);
      say(`${k.prefix}  ${k.label}: ${total} checks in ${days} days`);
      if (arg !== undefined) for (const r of rows) say(`  ${r.day}  ${r.chain}  ${r.checks}`);
    }
  } else {
    fail(
      'usage: keys create "<label>" | list | revoke <id or prefix> | usage [id or prefix] [days]',
    );
    process.exitCode = 1;
  }
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
} finally {
  await store.close();
}
