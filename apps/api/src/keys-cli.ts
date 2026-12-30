/**
 * The owner's API key tool (TP.3). Talks to the database in DATABASE_URL directly; the API
 * does not need to run.
 *
 *   pnpm --filter @baret/api keys create "<who it is for>" [plan]   prints the key once (plan: free)
 *   pnpm --filter @baret/api keys list
 *   pnpm --filter @baret/api keys plans                         the plans and their limits
 *   pnpm --filter @baret/api keys plan <id or prefix> <plan>     moves a key to another plan
 *   pnpm --filter @baret/api keys revoke <id or prefix>
 *   pnpm --filter @baret/api keys usage [id or prefix] [days]   checks and data reads per key (default 30 days)
 *   pnpm --filter @baret/api keys policy <id or prefix> <chain> <strict|balanced|permissive|file.json|clear>
 *                                                               binds the owner's policy to a key on a chain (TB.3c)
 *   pnpm --filter @baret/api keys policies <id or prefix>       the policies bound to a key
 *
 * Run `create` in your own terminal, not through a chat session: it prints the key itself.
 *
 * Against Render, use the database's external URL with `?sslmode=verify-full` (the internal URL
 * only resolves inside Render).
 */
import { readFileSync } from "node:fs";
import { getChain, policyContext } from "@baret/chains";
import {
  type ChainConfig,
  createPolicy,
  guardPolicySchema,
  POLICY_TEMPLATE_NAMES,
  type PolicyTemplateName,
} from "@baret/core";
import { openStore } from "@baret/store";

const say = (line: string) => process.stdout.write(`${line}\n`);
const fail = (line: string) => process.stderr.write(`${line}\n`);

const [command, arg, third, fourth] = process.argv.slice(2);
const url = process.env.DATABASE_URL?.trim();
if (!url) {
  fail("DATABASE_URL is not set");
  process.exit(1);
}

const store = openStore({ url, timeoutMs: 10_000 });

/** The one live key with this id or prefix. */
async function oneKey(idOrPrefix: string) {
  const keys = (await store.listApiKeys()).filter(
    (k) => !k.revoked_at && (k.id === idOrPrefix || k.prefix === idOrPrefix),
  );
  if (keys.length !== 1) throw new Error(`${keys.length} live keys match ${idOrPrefix}`);
  return keys[0] as (typeof keys)[number];
}
try {
  // Safe on a live database: the same migrations the API applies at start-up, under its lock.
  await store.migrate();
  if (command === "create" && arg) {
    const { key, row } = await store.createApiKey(arg, third ?? "free");
    say(`created ${row.prefix} for "${row.label}" on ${row.plan} (id ${row.id})`);
    say(`key (shown once, give it to the customer): ${key}`);
  } else if (command === "list") {
    for (const k of await store.listApiKeys()) {
      const state = k.revoked_at ? `revoked ${k.revoked_at.toISOString()}` : "live";
      say(`${k.prefix}  ${k.id}  ${k.created_at.toISOString()}  ${k.plan}  ${state}  ${k.label}`);
    }
  } else if (command === "plans") {
    for (const p of await store.listPlans()) {
      const month = p.monthly_checks === null ? "no limit" : `${p.monthly_checks} checks a month`;
      const minute = p.per_minute === null ? "no limit" : `${p.per_minute} requests a minute`;
      say(`${p.name}  ${month}  ${minute}`);
    }
  } else if (command === "plan" && arg && third) {
    const moved = await store.setKeyPlan(arg, third);
    say(
      moved.length === 0
        ? `no live key matches ${arg}`
        : `${moved[0]?.prefix} is now on ${third} (with every key of its account, if it has one)`,
    );
  } else if (command === "revoke" && arg) {
    const revoked = await store.revokeApiKey(arg);
    say(revoked.length === 0 ? `no live key matches ${arg}` : `revoked ${revoked[0]?.prefix}`);
  } else if (command === "policy" && arg && third && fourth) {
    const key = await oneKey(arg);
    const chain = getChain(third) as ChainConfig | undefined;
    if (!chain) throw new Error(`${third} is not a chain Baret supports`);
    if (fourth === "clear") {
      await store.setKeyPolicy(key.id, chain.id, null);
      say(`${key.prefix} on ${chain.id}: the request's own policy applies again`);
    } else {
      const policy = (POLICY_TEMPLATE_NAMES as readonly string[]).includes(fourth)
        ? createPolicy(fourth as PolicyTemplateName, policyContext(chain))
        : guardPolicySchema.parse(JSON.parse(readFileSync(fourth, "utf8")));
      await store.setKeyPolicy(key.id, chain.id, policy);
      say(`${key.prefix} on ${chain.id}: bound to ${fourth}; requests can no longer change it`);
    }
  } else if (command === "policies" && arg) {
    const key = await oneKey(arg);
    const rows = await store.keyPolicies(key.id);
    if (rows.length === 0) say(`${key.prefix}: no bound policy; each request's own applies`);
    for (const r of rows) say(`${key.prefix}  ${r.chain}  updated ${r.updatedAt.toISOString()}`);
  } else if (command === "usage") {
    const days = third ? Number(third) : 30;
    const keys = (await store.listApiKeys()).filter(
      (k) => arg === undefined || k.id === arg || k.prefix === arg,
    );
    if (keys.length === 0) say(`no key matches ${arg}`);
    for (const k of keys) {
      const rows = await store.usageOf(k.id, days);
      const total = rows.reduce((sum, r) => sum + r.checks, 0);
      const month = await store.monthUsage(k.id);
      const lookups = await store.lookupsOf(k.id, days);
      const reads = lookups.reduce((sum, r) => sum + r.lookups, 0);
      say(
        `${k.prefix}  ${k.label}: ${total} checks in ${days} days, ${month} this month, ${reads} data reads (${k.plan})`,
      );
      if (arg !== undefined) {
        for (const r of rows) say(`  ${r.day}  ${r.chain}  ${r.checks}`);
        for (const r of lookups) say(`  ${r.day}  ${r.route}  ${r.lookups}`);
      }
    }
  } else {
    fail(
      'usage: keys create "<label>" [plan] | list | plans | plan <id or prefix> <plan> | revoke <id or prefix> | usage [id or prefix] [days] | policy <id or prefix> <chain> <template|file.json|clear> | policies <id or prefix>',
    );
    process.exitCode = 1;
  }
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
} finally {
  await store.close();
}
