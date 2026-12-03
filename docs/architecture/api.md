# API (`apps/api`)

Status: **in progress** — Phase 1 routes built in `apps/api` and checked live against Monad testnet (2026-11-07); not deployed yet (T2.5)
Last verified: 2026-11-07

The engine as an HTTP service and an MCP server. One process serves every enabled chain (modular monolith). It is deployed on Render (`docs/operations/deployment.md`).

## 1. Stack

Fastify + TypeScript, Zod for every request and response, pino logs (JSON), `@fastify/rate-limit`, `@fastify/cors`. `tsx` in development; in production an esbuild bundle, `node dist/main.js` (`apps/api/scripts/build.mjs`; Metropolis ran `tsx` in production).

## 2. Routes (target)

| Method | Path | Purpose | Phase |
|---|---|---|---|
| GET | `/health` | Liveness, running commit, `forwardedHops` (count of X-Forwarded-For entries, to set the proxy hops) — **built** | 1 |
| GET | `/health/ready` | Per enabled chain: RPC reachable, right chain, simulation mode; `store` (`ok` / `unreachable` / `off`, ADR-0016) — **built** (provider flags come with T1.7) | 1 |
| GET | `/v1/chains` | Enabled chains and their capabilities (`docs/architecture/chain-adapters.md` §6) — **built** | 1 |
| POST | `/v1/analyze` | One transaction / message → `Verdict` — **built** | 1 |
| GET | `/v1/usage?days=` | The calling managed key's checks per UTC day and chain (`days` 1–90, default 30): `{ key: { prefix, label }, plan: { name, monthlyChecks, usedThisMonth, resetsAt }, days, total, usage: [{ day, chain, checks }] }`; never stopped by the plan limit. A check counts once it is answered with a verdict (200); counting runs after the answer and never changes or delays it. Owner keys and open calls are not counted (400 `managed_key_required`); no store → 503 `store_unavailable` — **built** (TP.4) | P |
| GET | `/v1/reputation?chain=&address=` | What Baret has seen of one address on one chain, from the check log: `{ chain, address, seen: { named, blocking, callers, firstSeen, lastSeen, codes: [{ code, named, blocking }] } }`. `named`: findings whose `recipient`, `contract`, `address`, `spender` or `operator` was this address (case-insensitive); `callers`: distinct managed keys, or client addresses for open calls. No verdict: an address never seen is all zeros and nulls, which is not "safe". Needs a key (owner or managed) even where the API is open (401); not metered or limited yet (TP.8b); no store → 503 `store_unavailable`. Live chain signals: TP.8a — **built** (TP.8) | P |
| GET | `/v1/auth/providers` | The sign-in providers set up on this deployment: `{ providers: ["github", "google"] }` (either, both or none); the site shows a button per provider — **built** (ADR-0019) | P |
| GET | `/v1/auth/:provider` | Sign-in (`github` or `google`; ADR-0018, ADR-0019): 302 to the provider with a one-time `state` (cookie `baret_oauth_state`, 10 min, bound to the provider) and the callback `<BARET_PUBLIC_URL>/api/v1/auth/<provider>/callback`. GitHub: no scope. Google: `openid email`. A provider not set up → 503 `sign_in_unavailable` — **built** (TP.9) | P |
| GET | `/v1/auth/:provider/callback` | Checks `state`, exchanges the code, reads the provider's user (GitHub: id and login; Google: `sub` and e-mail), opens a session (cookie `baret_session`, 30 days) and redirects to `<BARET_PUBLIC_URL>/account?signedin=<provider>` (the page marks that provider "last used" in the browser); on failure to `/account?signin=state|provider|store` — **built** | P |
| POST | `/v1/auth/logout` | Ends the session (204) — **built** | P |
| GET | `/v1/account` | The signed-in account: `{ account: { name, createdAt }, keys: [{ id, prefix, label, plan, createdAt, revokedAt }], maxKeys }` — **built** | P |
| POST | `/v1/account/keys` | `{ label }` (1–60 characters) → 201 a new Free key, shown once (`{ key, id, prefix, … }`); 409 `key_limit` past 5 live keys — **built** | P |
| DELETE | `/v1/account/keys/:id` | Revokes one of the account's own keys; another account's key → 404 — **built** | P |
| GET | `/v1/account/keys/:id/usage?days=` | One own key's usage: `{ days, total, usedThisMonth, resetsAt, usage }` — **built** | P |
| GET | `/v1/policy/templates?chain=` | Templates filled for one chain — **built** | 1 |
| POST | `/v1/market/webhook` | NEAR Agent Market events (ADR-0013): only when `NEAR_MARKET_TOKEN` and `NEAR_MARKET_WEBHOOK_SECRET` are set. Authenticated by the market's HMAC signature (`X-Market-Signature` over `<timestamp>.<raw body>`, timestamp within 5 min), not by API key; 401 otherwise. `hire.created` → 202 at once, then the brief is analysed in process and the verdict delivered; a repeated `X-Market-Delivery` → 200 `duplicate`; other events → 200 `ignored` — **built** | NEAR |
| POST | `/v1/explain` | Plain-language explanation of a verdict this server returned (LLM; decision copied, never generated) | 2 |
| POST | `/v1/policy/draft` | Rules proposed from a sentence (LLM; a proposal only) | 2 |
| GET | `/v1/audit/*` | History from the indexer of a chain that has one; 503 per chain otherwise, never an empty list | 2 |
| POST | `/mcp` | Baret checks as MCP tools for agents | 2 |
| POST | `/v1/analyze/batch` | Several requests, one answer each | 6 |
| — | x402 paywall on `/v1/analyze` | Pay per check without an API key | 6 |
| POST/GET | `/v1/keys` | Self-serve API keys (TP.9; keys are issued by the owner's CLI until then) | P |

`/v1/analyze` body:

```json
{
  "chain": "eip155:10143",
  "request": { "kind": "transaction", "tx": { "from": "0x…", "to": "0x…", "data": "0x…", "value": "0" } },
  "policyTemplate": "balanced",
  "account": "eip155:10143:0x…",
  "payment": { "origin": "https://…", "requirements": { } , "spendHistory": [] },
  "integratorRequestId": "optional"
}
```

`policy` (full `GuardPolicy` v2) or `policyTemplate`; neither → `balanced`.

## 3. Errors

One envelope: `{ "error": { "code", "message", "details"? } }`.

| HTTP | code | When |
|---|---|---|
| 400 | `invalid_request` | Body off schema, zero address, wrong chain id inside the transaction, … |
| 400 | `chain_unsupported` | Chain unknown or not enabled on this deployment |
| 401 / 402 | `unauthorized` / `payment_required` | No key when one is required, or a key that is unknown or revoked / no x402 payment (planned) |
| 503 | `store_unavailable` | A managed key could not be checked because the store did not answer — **never let through**; or usage could not be read |
| 400 | `managed_key_required` | `/v1/usage` called with an owner key or no key |
| 401 | `signed_out` | An account route without a live session |
| 403 | `origin_refused` | An account change (`POST`, `DELETE`) whose `Origin` is not the site |
| 409 | `key_limit` | The account already holds 5 live keys |
| 503 | `sign_in_unavailable` | No sign-in provider (or not the one asked for) is configured on this deployment |
| 429 | `rate_limited` | More than the minute's requests: a managed key's plan `per_minute` (`details`: `scope: "key"`, `plan`, `limit`, `retryAfter`), else `BARET_RATE_LIMIT_PER_MINUTE` from one client IP (`details`: `scope: "ip"`, `limit`); `retry-after` header |
| 429 | `monthly_limit` | A managed key's plan quota for this UTC calendar month is used up (`/v1/analyze` only; `details`: `plan`, `limit`, `used`, `resetsAt`) |
| 503 | `rpc_unavailable` | The chain cannot be read or answers as another chain — **never a verdict** |
| 503 | `<feature>_unavailable` | Optional feature not configured or its provider failed |

Clients treat any non-2xx as **Blocked** ("Can't reach Baret").

Every answer carries `x-request-id` (Fastify's request id; the same value is the verdict's `meta.requestId` and the check log's `request_id`), so a customer can name one call to support. Rate-limited routes carry `x-ratelimit-limit`, `x-ratelimit-remaining`, `x-ratelimit-reset` (seconds). CORS exposes all of them.

## 4. Auth and limits

- Development: open. Staging: open with IP limits. Production: `x-api-key` (required; refused at start-up without `BARET_API_KEYS`) or, later, x402 payment.
- **Keys (built, TP.3; `apps/api/src/app.ts`):** a key is required when `BARET_API_KEYS` is set. Two kinds: **owner keys** (`BARET_API_KEYS`, for the owner and the bootstrap) and **managed keys** (`bk_` + 43 base64url characters, issued per customer, stored as a SHA-256 in the store's `api_keys` table, never in clear). A key that is sent is always checked, even when keys are not required, so a request is never counted under a key it does not hold: unknown or revoked → 401 `unauthorized`; the store cannot be read → 503 `store_unavailable` (fail-closed; an owner key still works). Health routes and the signed market webhook need no key. The request carries its caller (`owner`, or `managed` with the key's id, prefix and label) for usage and the check log (TP.4, TP.5).
- **Issuing keys (owner):** `pnpm --filter @baret/api keys create "<who it is for>"` prints the key once; `keys list`; `keys revoke <id or prefix>` (a prefix that names two live keys revokes none); `keys usage [id or prefix] [days]` (every key's total and this month's, or one key's days); `keys plans`; `keys plan <id or prefix> <plan>`; `keys create "<label>" [plan]` (default `free`). Run `create` in a terminal of your own, not through a chat session: it prints the key.
- **Developer accounts (built, TP.9 API part; ADR-0018, ADR-0019, `apps/api/src/auth.ts`, `apps/api/src/oauth.ts`):** a developer signs in with GitHub or Google and manages their own keys; the routes above. They use the session cookie, not an API key, even where keys are required. The site reaches them through its own `/api` rewrite, so the cookie is first-party on usebaret.com. Account writes need the site's `Origin` (`BARET_PUBLIC_URL`). The store holds the account's name and its identities (GitHub id and login; Google `sub` and e-mail) and the session's hash, nothing else from either provider. Accounts are never joined across providers by e-mail.
- **Plans (built, TP.7, TP.7a):** a plan is a row of the store's `plans` table: a name, the verdicts it allows per UTC calendar month and the requests a key on it may make per minute (`NULL`: no limit). `/v1/usage` shows both. Shipped: `free` (10 000, `docs/PRODUCT.md` §4) and `unlimited` (the owner, licences, pilots). The paid tiers' quotas wait for the owner (`TASKS.md` D13); adding one is a migration, no code. Before a managed key's `/v1/analyze`, its month's verdicts are read from `usage_daily`: at or over the quota → 429 `monthly_limit`; the quota cannot be read → 503 `store_unavailable` (never a free verdict). Owner keys and open calls have no quota. Counting happens after the answer, so concurrent calls at the edge of the quota can pass it by a few. It uses `DATABASE_URL` (from `apps/api/.env` or the shell); against Render use the database's external URL with `?sslmode=verify-full` (node-postgres 8 already treats `require` as `verify-full` and warns that pg 9 will weaken it to libpq's `require`; checked against the staging database on 2026-11-29). Code: `apps/api/src/keys-cli.ts`.
- **Per-minute limits (built, TP.7a; `apps/api/src/app.ts`):** one `@fastify/rate-limit` registration. Its check is a route hook, so it runs after the key hook: a checked managed key is limited on its own bucket (`key:<id>`) at its plan's `per_minute` (migration 7: `free` 60, `unlimited` 600; `NULL` would mean no per-key limit), and it no longer shares the per-IP bucket, so a customer's servers behind one IP are not throttled by the IP limit. Everyone else (open calls, owner keys, the sites' edge) is limited per client IP (`BARET_RATE_LIMIT_PER_MINUTE`, default 120). A made-up key gets 401 from the key hook before any limit is read. Buckets are in memory: each API instance keeps its own (ADR-0016, no Redis yet). Found and fixed 2026-12-03: the 429 went out with status 200 (the error handler sent the limiter's error without its status).
- Planned: stricter per-route limits on LLM and write routes, daily budgets on anything that costs money (LLM calls, paid provider lookups).
- CORS: explicit origin list per environment.
- Before mainnet the per-IP bucket must be correct behind Render's proxy (Metropolis G-01: every visitor shared one bucket).

## 5. Configuration

Every variable is listed in `docs/operations/environments.md`; `apps/api/src/config.ts` validates them at start-up and refuses to boot on an invalid value. A chain is enabled when its RPC URL variable is set. Optional features are enabled when their keys are set, and `/health/ready` shows which.

## 6. State

In memory for now (verdict cache for `/v1/explain`, LLM answer cache, rate-limit buckets, daily budgets). Store (ADR-0016): a Render Postgres database per environment, reached only through `packages/store`. Built (TP.2): with `DATABASE_URL` set the API opens it, applies pending migrations at start-up (one transaction under an advisory lock), closes it on shutdown, and `/health/ready` answers 503 while it does not answer (`store`: `ok` / `unreachable` / `off`). The API starts with or without it (ADR-0017, `apps/api/src/store-gate.ts`): until the migrations have run, managed keys get 503 `store_unavailable`, `/v1/usage` 503, usage and the check log are skipped, and the migrations are retried every 30 s; a schema the code does not know is not retried and the store stays off. Tables: `api_keys` (TP.3, §4), `usage_daily` (TP.4: one counter per managed key, chain and UTC day), `check_log` (TP.5, below), `plans` and `api_keys.plan` (TP.7, §4), `plans.per_minute` (TP.7a, §4).

**Check log (TP.5, ADR-0016 §3).** Every `POST /v1/analyze` call, whatever its answer, is written to `check_log` after the answer is sent; a failed write is logged and never changes or delays a verdict. On when the store is open and `BARET_ENV` is not `production` (ADR-0016 §5: production waits for the privacy review, TP.13); set in `apps/api/src/main.ts`. A row holds:

| Column | What |
|---|---|
| `at`, `duration_ms`, `request_id`, `engine_version` | when, how long the answer took, Fastify's request id, the engine that answered |
| `caller`, `key_id` | `owner` / `managed` / `anonymous`; the managed key's id |
| `status`, `decision` | the HTTP status; the verdict's decision when it is 200 |
| `chain` | the body's `chain` as sent (may be one the API does not serve) |
| `client_ip`, `user_agent`, `origin` | the client as `clientOf` resolves it (the same trust rules as the rate limit), raw (owner, 2026-11-29); the two headers as sent |
| `request`, `response` | the body as received and the answer as sent (verdict or error envelope), as JSON; NUL characters become U+FFFD so a hostile body is still kept |

What the check log keeps is also stated to the public in the privacy policy (`packages/content/src/web/legal.content.ts`, `/privacy`): a change here changes it in the same PR.

**What the data can feed (TP.6).** `pnpm --filter @baret/api data [days] [--json]` (`apps/api/src/data-cli.ts`, `packages/store/src/data-report.ts`) prints what the log holds: calls, distinct clients and keys, status, caller, verdicts per chain and decision, finding codes (and how often they blocked), the addresses findings named (`recipient`, `contract`, `address`, `spender`, `operator`) with their codes, user agents, origins, calls per day. Counts only; no client IP is printed.

| Data | Could feed |
|---|---|
| Addresses named by blocking findings, with codes, chains and counts | reputation lookup (TP.8), threat feed (TP.12) |
| Finding codes per chain over time | threat reports (PRODUCT.md §4), detector tuning |
| Verdicts per chain and decision, calls per day | traction numbers for grants and investors |
| User agents, origins, keys | who integrates Baret and how (sales, pilots) |
| Full requests and verdicts | replaying a detector change against real traffic; incident analysis |
| Client IPs | distinct-client counts only; the most legally sensitive field (TP.13) | Rate limits stay in memory until there is more than one instance. Audit history comes from indexers, never from the API's memory.

## 7. Not built yet

Every route from phase 2 on; managed keys; a shared store.
