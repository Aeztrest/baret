# @baret/store

Status: **built** (2026-11-29): connection, migrations, managed API keys (TP.3), usage (TP.4), check log (TP.5), data report (TP.6), plans (TP.7), reputation (TP.8), accounts (TP.9), x402 ledger (TB.3a, 2026-12-09), key policies (TB.3c, 2026-12-09)

The API's Postgres (ADR-0016): one Render Postgres per environment, reached only through this package. No chain code, no `@baret` dependency.

| File | What |
|---|---|
| `src/sql.ts` | `Sql`: the store's whole view of a database (`query`, `exec`, `transaction`, `close`). `PgSql`: node-postgres pool with a timeout per query and per connection attempt. |
| `src/migrate.ts` | `migrate`: applies pending migrations in one transaction under an advisory lock; refuses a database ahead of the code, a renamed migration, or a list with gaps. |
| `src/migrations.ts` | `MIGRATIONS`: the schema, append only. |
| `src/api-keys.ts` | Managed API keys (TP.3): `createApiKey` (`bk_` + 32 random bytes; only the SHA-256 is stored, the key is returned once), `findApiKey` (live keys only; throws, never null, when the database fails), `listApiKeys`, `revokeApiKey` (by id or prefix; an ambiguous prefix revokes none). |
| `src/usage.ts` | Usage metering (TP.4): `countCheck` (one upsert per key, chain, UTC day), `usageOf` (the last 1–90 days, today included). |
| `src/plans.ts` | Plans (TP.7): `listPlans`; a key's plan is checked against the table (`unknown plan …`), `setKeyPlan` moves a key, `monthUsage` (in `src/usage.ts`) reads this UTC month's verdicts. |
| `src/reputation.ts` | `reputationOf(chain, address)` (TP.8): how often findings named an address, by code, callers, first and last seen; shares the finding and value row fragments with `src/data-report.ts`. |
| `src/accounts.ts` | Developer accounts and sessions (TP.9, ADR-0018, ADR-0019): `signIn(provider, subject, name)` (an identity per provider user, never joined by e-mail), `createSession` / `findSession` / `deleteSession` (SHA-256 of the token, 30 days), `listAccountKeys`, `createAccountKey` (Free, at most `MAX_ACCOUNT_KEYS` live, counted under a row lock), `revokeAccountKey` and `ownsKey` (own keys only). |
| `src/account-activity.ts` | The dashboard's reads (TF.25), each starting from the account's id: `accountActivity` (checks, how they ended, the newest one), `accountSpending` (the caps' rolling windows), `accountSpendingByDay`, `accountPayments` (pages, newest first), `latestPaymentId`, `accountPolicies`. `src/x402-approvals.ts` adds `accountApprovals`, `decideAccountApproval` (ADR-0035) and `dropApproval`; migration 18 adds `cautions`, `blocks` and `last_at` to `usage_daily`. |
| `src/account-checks.ts` | `accountChecks` (ADR-0040): the checks of one account's keys from the check log, newest first, paged with `after` and `before`; migration 22 adds its index. |
| `src/accounts.ts` (`acceptTerms`, `termsAcceptedAt`), `src/check-log.ts` (`pruneCheckLog`) | ADR-0037: which version of the terms an account accepted and when (migration 20), and the limits of the check log (IPs 90 days, records 12 months). |
| `src/key-policy.ts` | Policies bound to a key per chain (TB.3c, ADR-0024): `keyPolicy`, `keyPolicies`, `setKeyPolicy` (null unbinds). Kept as JSON; the API validates them. |
| `src/x402-ledger.ts` | The x402 ledger (TB.3a, ADR-0023): `recordPayment` (one row per key and request hash; the payee lower-cased), `ledgerView(keyId, { chain, payTo })` (the last 24 hours, and whether the key paid this payee before). |
| `src/check-log.ts` | The check log (TP.5): `logCheck` writes one `/v1/analyze` call (columns: `docs/architecture/api.md` §6). |
| `src/data-report.ts` | `dataReport(days)` (TP.6): what the check log holds, as counts; the addresses findings named (`ADDRESS_VALUE_KEYS`) are the threat feed's seed. |
| `src/testing/` | exported as `@baret/store/testing` for the API's tests. |
| `src/store.ts` | `Store` (`migrate`, `ping`, the key and usage methods, `close`), `openStore({ url, timeoutMs })`. Features add their methods here. |
| `src/testing/pglite.ts` | Tests only: a real Postgres in WebAssembly (PGlite) behind `Sql`, so every query is checked by Postgres without a server. `src/pg.test.ts` also runs `PgSql` (node-postgres) over the wire protocol against PGlite on a local port. |

Every row read is parsed with a Zod schema before it leaves the package. `pnpm --filter @baret/store test` runs against PGlite; no database or Docker needed.

The API opens the store when `DATABASE_URL` is set and migrates at start-up, serving without it until that passes (`apps/api/src/store-gate.ts`, ADR-0017); details in `docs/architecture/api.md` §6.
