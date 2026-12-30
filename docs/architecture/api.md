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
| GET | `/.well-known/baret-keys.json` | The public key this deployment signs verdicts with (TB.7): `{ keys: [{ alg: "Ed25519", publicKey }] }`, empty when it signs none. No API key needed. Pin it from the docs or another channel: a proxy that can change a verdict can change this answer too — **built** | B |
| GET | `/v1/chains` | Enabled chains and their capabilities (`docs/architecture/chain-adapters.md` §6) — **built** | 1 |
| POST | `/v1/analyze` | One transaction / message → `Verdict` — **built** | 1 |
| POST | `/v1/explain` | A recent verdict of the caller in plain words (**built**, ADR-0034): `{ requestId, language: en \| tr \| zh }` → `{ decision, explanation, language, model }`; decision copied, never generated; 404 `verdict_unknown`, 422 `nothing_to_explain` (no findings), 503 `explain_unavailable` | 2 |
| GET | `/v1/usage?days=` | The calling managed key's checks per UTC day and chain (`days` 1–90, default 30): `{ key: { prefix, label }, plan: { name, monthlyChecks, perMinute, usedThisMonth, resetsAt }, days, total, usage: [{ day, chain, checks }], lookups: { total, usage: [{ day, route, lookups }] } }` (`lookups`: data reads, TP.8b); never stopped by the plan limit. A check counts once it is answered with a verdict (200); counting runs after the answer and never changes or delays it. Owner keys and open calls are not counted (400 `managed_key_required`); no store → 503 `store_unavailable` — **built** (TP.4) | P |
| GET | `/v1/key/policy?chain=` | The assets the calling managed key may pay x402 in, from the policy its owner bound to it (TB.24h-2): `{ chain, bound, allowedAssets }`; `allowedAssets` null: none bound. The caps and pins are not told, since the key's holder is the agent they restrain | P |
| GET | `/v1/reputation?chain=&address=` | What Baret has seen of one address on one chain, from the check log: `{ chain, address, seen: { named, blocking, callers, firstSeen, lastSeen, codes: [{ code, named, blocking }] } }`. `named`: findings whose `recipient`, `contract`, `address`, `spender` or `operator` was this address (case-insensitive); `callers`: distinct managed keys, or client addresses for open calls. No verdict: an address never seen is all zeros and nulls, which is not "safe". Needs a key (owner or managed) even where the API is open (401); counted per managed key (TP.8b, `lookup_daily`), not limited yet; no store → 503 `store_unavailable`. `live` (TP.8a): `{ status: ok \| unsupported \| unavailable, signals: [{ code, values, details? }], facts, sources }` from the family adapter's `signals` (`docs/architecture/chain-adapters.md`), read now; `unsupported` for a chain this API does not serve, `unavailable` when the read failed (never "clean"); an address the family cannot read → 400 — **built** (TP.8, TP.8a) | P |
| POST | `/v1/approvals` | A managed key asks its owner to approve one x402 payment above `approveAbove` (TB.24g): body `{ payment }` as in `/v1/analyze`; 201 `{ id, status: "pending", expiresAt, terms }` (15 minutes to decide). The owner gets a one-time link from the notifier; the caller never sees its token. Owner keys and open calls: 403 `managed_key_required`; more than 10 waiting: 429 `approvals_waiting`; no channel to the owner: 503 `approval_unavailable` (the case until e-mail is wired) — **built** | P |
| GET | `/v1/approvals/:id` | That key's approval: `{ id, status: pending / approved / rejected / expired / used, expiresAt, terms }`; another key's: 404 — **built** (TB.24g) | P |
| POST | `/v1/approvals/owner/view`, `/v1/approvals/owner/decide` | The owner's link: `{ token }` shows the terms; `{ token, decision: "approve" / "reject" }` decides once (409 `approval_closed` after). No API key: the one-time token (32 random bytes, only its SHA-256 stored) is the credential; a wrong token is 404 — **built** (TB.24g) | P |
| GET | `/v1/openapi.json` | This API as OpenAPI 3.1 (`apps/api/src/openapi.ts`): `/v1/analyze`'s request and the verdict generated from the engine's own Zod schemas; the other answers described there and checked against real answers in `apps/api/src/store.test.ts`; `servers` is the host it was asked on. Public, no key. Sign-in, account and market-webhook routes are left out (the site's own and one partner's) — **built** | P |
| GET | `/v1/codes` | Every finding code: `{ codes: [{ code, severity, rule, families, threat: { class, indicatorKeys, curated } \| null }], threatClasses: [{ class, codes }], confidence }`. Public reference data: no key needed even where keys are required; cached an hour — **built** (TP.12, §7) | P |
| GET | `/v1/threats` | The threat feed (§7): indicators that customers' checks flagged — **built** (TP.12) | P |
| GET | `/v1/threats/stats?days=&chain=` | The feed's counts over a window (§7) — **built** (TP.12) | P |
| GET | `/v1/auth/providers` | The sign-in providers set up on this deployment: `{ providers: ["github", "google"] }` (either, both or none); the site shows a button per provider — **built** (ADR-0019) | P |
| GET | `/v1/auth/:provider` | Sign-in (`github` or `google`; ADR-0018, ADR-0019): 302 to the provider with a one-time `state` (cookie `baret_oauth_state`, 10 min, bound to the provider) and the callback `<BARET_PUBLIC_URL>/api/v1/auth/<provider>/callback`. GitHub: `user:email` (read-only; the primary verified address is kept, ADR-0026). Google: `openid email`. A provider not set up → 503 `sign_in_unavailable` — **built** (TP.9) | P |
| GET | `/v1/auth/:provider/callback` | Checks `state`, exchanges the code, reads the provider's user (GitHub: id and login; Google: `sub` and e-mail), opens a session (cookie `baret_session`, 30 days) and redirects to `<BARET_PUBLIC_URL>/account?signedin=<provider>` (the page marks that provider "last used" in the browser); on failure to `/account?signin=state|provider|store` — **built** | P |
| POST | `/v1/auth/logout` | Ends the session (204) — **built** | P |
| GET | `/v1/account` | The signed-in account: `{ account: { name, createdAt, approvalEmail }, terms: { version, acceptedAt }, keys: [{ id, prefix, label, plan, createdAt, revokedAt }], maxKeys }` — **built** | P |
| PUT | `/v1/account/approval-email` | `{ email }` → 202 `{ email, expiresAt }`: sends a confirmation link to the address (`<site>/account/confirm-email#<token>`, 24 hours, once); the address is not used until it is confirmed. 400 not an address, 429 `too_many_confirmations` past 5 an hour, 503 `email_unavailable` with no mail service, 502 `email_not_sent` when the mail service refuses the send (the link is taken back and does not count against the limit). Needs the site's Origin (TB.24g-2) — **built** | P |
| POST | `/v1/account/approval-email/confirm` | `{ token }` → `{ email }`: the account's approval address becomes the one the link was sent to; a used, expired or unknown token is 404. No session needed (the owner may open it on another device); needs the site's Origin (TB.24g-2) — **built** | P |
| DELETE | `/v1/account/approval-email` | Forgets the approval address → 204; approval requests then answer 503 (TB.24g-2) — **built** | P |
| POST | `/v1/account/terms` | `{ version }`, the one `GET /v1/account` named → `{ version, acceptedAt }` (ADR-0037); accepting again keeps the first time; 409 `terms_changed` for any other version — **built** | P |
| POST | `/v1/account/keys` | `{ label }` (1–60 characters) → 201 a new Free key, shown once (`{ key, id, prefix, … }`); 403 `terms_not_accepted` before the current terms are accepted; 409 `key_limit` past 5 live keys — **built** | P |
| DELETE | `/v1/account/keys/:id` | Revokes one of the account's own keys; another account's key → 404 — **built** | P |
| GET | `/v1/account/keys/:id/usage?days=` | One own key's usage: `{ days, total, usedThisMonth, resetsAt, usage }` — **built** | P |
| GET | `/v1/account/keys/:id/policies` | The policies bound to one own key: `{ policies: [{ chain, policy, updatedAt }] }` (TB.3c, ADR-0024) — **built** | B |
| PUT | `/v1/account/keys/:id/policy` | Binds a policy to one own key on a chain: `{ chain, template }` or `{ chain, policy }` (a full GuardPolicy; `null` unbinds) → `{ chain, policy }`; a bad body 400, an unknown chain 400 `chain_unsupported`, another account's key 404. Needs the site's Origin, like the other writes (TB.3c, ADR-0024) — **built** | B |
| GET | `/v1/account/overview` | What the account's agents (its keys) did: `{ now, agents: [{ keyId, lastCheckAt, lastCheckDay, checksToday, checksMonth, checks30d, cautions30d, blocked30d, budgets, rules }], approvals, latestPayment }`; §6 "Dashboard reads" (TF.25) — **built** | F |
| GET | `/v1/account/spending?days=` | Allowed x402 payments per UTC day, key, chain and asset: `{ days, spending: [{ day, keyId, chain, asset, amount, payments }] }`; `days` 1 to 90, default 30 (TF.25) — **built** | F |
| GET | `/v1/account/payments?key=&before=&limit=` | The x402 payments Baret allowed the account's keys, newest first: `{ payments: [{ id, keyId, chain, asset, payTo, amount, origin, decision, at }], next }`; `before` is the `next` of the page before, `limit` 1 to 100, default 25. Another account's `key` gives an empty list (TF.25) — **built** | F |
| POST | `/v1/account/approvals/:id` | `{ decision: "approve" \| "reject" }`: the signed-in owner answers a waiting approval of their own live key; 404 not theirs, 409 `approval_closed` decided or expired. Needs the site's Origin (ADR-0035) — **built** | F |
| GET | `/v1/policy/templates?chain=` | Templates filled for one chain — **built** | 1 |
| POST | `/v1/market/webhook` | NEAR Agent Market events (ADR-0013): only when `NEAR_MARKET_TOKEN` and `NEAR_MARKET_WEBHOOK_SECRET` are set. Authenticated by the market's HMAC signature (`X-Market-Signature` over `<timestamp>.<raw body>`, timestamp within 5 min), not by API key; 401 otherwise. `hire.created` → 202 at once, then the brief is analysed in process and the verdict delivered; a repeated `X-Market-Delivery` → 200 `duplicate`; other events → 200 `ignored` — **built** | NEAR |
| POST | `/v1/policy/draft` | Rules proposed from a sentence (LLM; a proposal only) | 2 |
| GET | `/v1/audit/*` | History from the indexer of a chain that has one; 503 per chain otherwise, never an empty list | 2 |
| POST | `/mcp` | Baret checks as MCP tools for agents | 2 |
| POST | `/v1/analyze/batch` | Several requests, one answer each | 6 |

`/v1/analyze` body:

```json
{
  "chain": "eip155:10143",
  "request": { "kind": "transaction", "tx": { "from": "0x…", "to": "0x…", "data": "0x…", "value": "0" } },
  "policyTemplate": "balanced",
  "account": "eip155:10143:0x…",
  "payment": { "origin": "https://…", "requirements": { } , "spendHistory": [] },
  "origin": "https://app.example",
  "integratorRequestId": "optional"
}
```

`payment.requirements.facilitatorAddress` (the account the 402 says will settle, x402 `upto`) and `payment.salt` (x402 `upto` through EIP-3009, `docs/chains/evm.md`) are optional.

`payment.signedOffer` (optional, TB.24b-2): the seller's signed offer for this payment exactly as its 402 sent it (`{ format, signature, payload? }`, x402 `offer-receipt`). Baret checks it itself (`apps/api/src/offer-check.ts`; the verification is `@baret/chain-evm/offer-receipt`, the same code the agent runs): the terms are the payment's, it is for this `origin`, it has not expired, and the key is the payee's or one the site publishes. Otherwise `X402_OFFER_INVALID`. Leaving the offer out raises nothing, so it protects against a changed 402, not against a caller that hides one. Finding the key asks a host the caller names, so that request is fenced: `https` on port 443 to a named host, public addresses only (checked on the address connected to), no redirects, at most 64 KB and 3 s. The `_controllers.<host>` record is read over HTTPS from Cloudflare's resolver, which validates DNSSEC: a forged answer for a signed zone is no record. A site whose key cannot be read does not vouch for the payment.

`policy` (full `GuardPolicy` v2) or `policyTemplate`; neither → `balanced`. `attest: true` (TB.7) asks for a signed verdict (`docs/architecture/engine.md` §6). `origin` (TB.4): the site the wallet or agent is talking to; a sign-in message (EIP-4361 / CAIP-122; NEAR NEP-413; a Stellar SEP-10 challenge, TB.4a) for any other site is `SIGN_IN_DOMAIN_MISMATCH` (blocked), and one checked without `origin` is `SIGN_IN_ORIGIN_UNKNOWN` (caution).

## 3. Errors

One envelope: `{ "error": { "code", "message", "details"? } }`.

| HTTP | code | When |
|---|---|---|
| 400 | `invalid_request` | Body off schema, zero address, wrong chain id inside the transaction, … |
| 400 | `chain_unsupported` | Chain unknown or not enabled on this deployment |
| 401 / 402 | `unauthorized` / `payment_required` | No key when one is required, or a key that is unknown or revoked / no x402 payment (planned) |
| 503 | `store_unavailable` | A managed key could not be checked because the store did not answer — **never let through**; or the policy bound to the key could not be read or no longer parses (ADR-0024); or usage could not be read; or an x402 payment Baret allowed for a managed key could not be recorded in its ledger (ADR-0023: no verdict) |
| 503 | `ledger_busy` | Other x402 payments of the same managed key kept being counted while this one was judged (TB.3d): no verdict, ask again |
| 400 | `managed_key_required` | `/v1/usage` called with an owner key or no key |
| 401 | `signed_out` | An account route without a live session |
| 403 | `origin_refused` | An account change (`POST`, `DELETE`) whose `Origin` is not the site |
| 409 | `key_limit` | The account already holds 5 live keys |
| 403 | `plan_required` | A managed key whose plan does not include the feature (`details`: `feature`, `plan`); today the threat feed |
| 403 | `owner_only` | An option for owner keys only (`include=own` on the threat feed) |
| 503 | `sign_in_unavailable` | No sign-in provider (or not the one asked for) is configured on this deployment |
| 429 | `rate_limited` | More than the minute's requests: a managed key's plan `per_minute` (`details`: `scope: "key"`, `plan`, `limit`, `retryAfter`), else `BARET_RATE_LIMIT_PER_MINUTE` from one client IP (`details`: `scope: "ip"`, `limit`); `retry-after` header |
| 429 | `monthly_limit` | A managed key's plan quota for this UTC calendar month is used up (`/v1/analyze` only; `details`: `plan`, `limit`, `used`, `resetsAt`) |
| 503 | `rpc_unavailable` | The chain cannot be read or answers as another chain — **never a verdict** |
| 503 | `attestation_unavailable` | The request has `attest: true` and this deployment has no key to sign with; answered before anything is counted |
| 503 | `<feature>_unavailable` | Optional feature not configured or its provider failed |

Clients treat any non-2xx as **Blocked** ("Can't reach Baret").

Every answer carries `x-request-id` (Fastify's request id; the same value is the verdict's `meta.requestId` and the check log's `request_id`), so a customer can name one call to support. Rate-limited routes carry `x-ratelimit-limit`, `x-ratelimit-remaining`, `x-ratelimit-reset` (seconds). CORS exposes all of them.

**Error tracking (ADR-0033).** With `SENTRY_DSN` set, whatever the API logs at `warn` or above with an `err`, and a crash, is also sent to Sentry (`apps/api/src/error-tracking.ts`), at most once a minute per kind of error. Sent: the error's class, code and stack frames, the fixed log text, and the tags `chain`, `route`, `method`, `source`, `provider` and `request_id`. Never sent: the error's own message, the request's body, URL or headers, addresses, IPs or keys.

## 4. Auth and limits

- Development: open. Staging: open with IP limits. Production: `x-api-key` (required; refused at start-up without `BARET_API_KEYS`). Two keyless calls are let through where keys are required: `POST /v1/analyze` and `POST /v1/explain` marked by the site's edge (`BARET_EDGE_SECRET`), so the live check on the site works; 20 a minute each per visitor.
- **Keys (built, TP.3; `apps/api/src/app.ts`):** a key is required when `BARET_API_KEYS` is set. Two kinds: **owner keys** (`BARET_API_KEYS`, for the owner and the bootstrap) and **managed keys** (`bk_` + 43 base64url characters, issued per customer, stored as a SHA-256 in the store's `api_keys` table, never in clear). A key that is sent is always checked, even when keys are not required, so a request is never counted under a key it does not hold: unknown or revoked → 401 `unauthorized`; the store cannot be read → 503 `store_unavailable` (fail-closed; an owner key still works). Health routes and the signed market webhook need no key. The request carries its caller (`owner`, or `managed` with the key's id, prefix and label) for usage and the check log (TP.4, TP.5).
- **Issuing keys (owner):** `pnpm --filter @baret/api keys create "<who it is for>"` prints the key once; `keys list`; `keys revoke <id or prefix>` (a prefix that names two live keys revokes none); `keys usage [id or prefix] [days]` (every key's total and this month's, or one key's days); `keys plans`; `keys plan <id or prefix> <plan>`; `keys create "<label>" [plan]` (default `free`). Run `create` in a terminal of your own, not through a chat session: it prints the key.
- **Developer accounts (built, TP.9 API part; ADR-0018, ADR-0019, `apps/api/src/auth.ts`, `apps/api/src/oauth.ts`):** a developer signs in with GitHub or Google and manages their own keys; the routes above. They use the session cookie, not an API key, even where keys are required. The site reaches them through its own `/api` rewrite, so the cookie is first-party on the dashboard's host, app.usebaret.com (ADR-0030). Account writes need the site's `Origin` (`BARET_PUBLIC_URL`). The store holds the account's name and its identities (GitHub id and login; Google `sub` and e-mail) and the session's hash, nothing else from either provider. Accounts are never joined across providers by e-mail.
- **Plans (built, TP.7, TP.7a):** a plan is a row of the store's `plans` table: a name, the verdicts it allows per UTC calendar month and the requests a key on it may make per minute (`NULL`: no limit). `/v1/usage` shows both. Shipped: `free` (10 000, `docs/PRODUCT.md` §4) and `unlimited` (the owner, licences, pilots). The paid plans (`starter` 20 000 and 60 a minute, `builder` 60 000 and 120, `growth` 250 000 and 300, `scale` 1 000 000 and 600; migration 19, D13, the sums in `docs/PRODUCT.md` §4) are rows nobody is on until billing exists (TP.10). The limit is per key today; per account before a plan is sold (TP.7b). Before a managed key's `/v1/analyze`, its month's verdicts are read from `usage_daily`: at or over the quota → 429 `monthly_limit`; the quota cannot be read → 503 `store_unavailable` (never a free verdict). Owner keys and open calls have no quota. Counting happens after the answer, so concurrent calls at the edge of the quota can pass it by a few. It uses `DATABASE_URL` (from `apps/api/.env` or the shell); against Render use the database's external URL with `?sslmode=verify-full` (node-postgres 8 already treats `require` as `verify-full` and warns that pg 9 will weaken it to libpq's `require`; checked against the staging database on 2026-11-29). Code: `apps/api/src/keys-cli.ts`.
- **Per-minute limits (built, TP.7a; `apps/api/src/app.ts`):** one `@fastify/rate-limit` registration. Its check is a route hook, so it runs after the key hook: a checked managed key is limited on its own bucket (`key:<id>`) at its plan's `per_minute` (migration 7: `free` 60, `unlimited` 600; `NULL` would mean no per-key limit), and it no longer shares the per-IP bucket, so a customer's servers behind one IP are not throttled by the IP limit. Everyone else (open calls, owner keys, the sites' edge) is limited per client IP (`BARET_RATE_LIMIT_PER_MINUTE`, default 120). A made-up key gets 401 from the key hook before any limit is read. Buckets are in memory: each API instance keeps its own (ADR-0016, no Redis yet). Found and fixed 2026-12-03: the 429 went out with status 200 (the error handler sent the limiter's error without its status).
- **The model's budget (built, ADR-0034):** at most `BARET_LLM_DAILY_LIMIT` model calls a UTC day for the whole deployment (default 200); an answer already written for the same decision, codes and language costs none. Planned: stricter limits on write routes and a budget on paid provider lookups.
- CORS: explicit origin list per environment.
- Before mainnet the per-IP bucket must be correct behind Render's proxy (Metropolis G-01: every visitor shared one bucket).

## 5. Configuration

Every variable is listed in `docs/operations/environments.md`; `apps/api/src/config.ts` validates them at start-up and refuses to boot on an invalid value. A chain is enabled when its RPC URL variable is set. Optional features are enabled when their keys are set, and `/health/ready` shows which.

## 6. State

In memory for now (the last 5 000 verdicts' decision and codes for `/v1/explain`, its answers and its count of the day, rate-limit buckets): a restart forgets them. Store (ADR-0016): a Render Postgres database per environment, reached only through `packages/store`. Built (TP.2): with `DATABASE_URL` set the API opens it, applies pending migrations at start-up (one transaction under an advisory lock), closes it on shutdown, and `/health/ready` answers 503 while it does not answer (`store`: `ok` / `unreachable` / `off`). The API starts with or without it (ADR-0017, `apps/api/src/store-gate.ts`): until the migrations have run, managed keys get 503 `store_unavailable`, `/v1/usage` 503, usage and the check log are skipped, and the migrations are retried every 30 s; a schema the code does not know is not retried and the store stays off. Tables: `api_keys` (TP.3, §4), `usage_daily` (TP.4: one counter per managed key, chain and UTC day), `check_log` (TP.5, below), `plans` and `api_keys.plan` (TP.7, §4), `plans.per_minute` (TP.7a, §4), `plans.threat_feed` (TP.12, §7), `check_review` (TP.22, below), `lookup_daily` (TP.8b: one counter per managed key, data route and UTC day; a `/v1/reputation`, `/v1/threats` or `/v1/threats/stats` answer of 200 to a managed key is counted after it is sent; owner keys are not counted; no quota yet, D13), `x402_ledger` (TB.3a, ADR-0023, migration 11), `api_key_policies` (TB.3c, ADR-0024, migration 12), `x402_approvals` (TB.24g, migration 14), `accounts.approval_email` and `email_confirmations` (TB.24g-2, migration 15), `accounts.email` (ADR-0026, migration 16: the e-mail the sign-in provider verified), `x402_cap_alerts` (TB.24g-4, migration 17), `reported_sources` and `reported_entries` (TB.19, ADR-0025, migration 13: the public lists the API fetches, kept out of the repository by their licence; `apps/api/src/reported-feed.ts` fetches each every 6 hours under an advisory lock, refuses an answer that is too small or halves the list, and reads the lists into memory every 30 minutes; a configured list never loaded or older than 72 hours fails the blocklist closed).

**Policy bound to a key (TB.3c, ADR-0024; `apps/api/src/app.ts`, `apps/api/src/auth.ts`, `packages/store/src/key-policy.ts`).** Before a managed key's `/v1/analyze`, the API reads the policy bound to the key on the request's chain; when there is one it replaces the request's `policy` or `policyTemplate`, and the verdict lists the source `key-policy`. The owner binds it with the account routes (§2) or `keys policy <id or prefix> <chain> <strict|balanced|permissive|file.json|clear>` (`keys policies <id or prefix>` lists them). Owner keys and open calls are not affected.

**x402 ledger (TB.3a, ADR-0023; `apps/api/src/app.ts`, `packages/store/src/x402-ledger.ts`).** For a `/v1/analyze` call by a managed key with a valid `payment`, the API reads the key's ledger first (`ledgerView`: payments of the last 24 hours, and whether the key paid this `payTo` on this network before) and passes it to the engine, which uses it instead of the request's `spendHistory` and adds `X402_NEW_PAYEE` (warning) for a payee the key never paid and the owner did not pin. It also reads the payees the key paid at the request's origin on that network (`originPayees`, any age, at most 100); they replace the request's `previousPayees`, so a payee outside them is `X402_PAYEE_CHANGED` (TB.24c). The verdict lists the source `payment-ledger` (`ok` / `unavailable`). An unreadable ledger is no history and a new payee. A `safe` or `caution` verdict is recorded before it is sent (chain, asset, lower-cased payee, amount asked, origin, request id, SHA-256 of chain and request: a retry is one row); a record that fails → 503 `store_unavailable`, no verdict. Owner keys and open calls (the benchmark) are stateless as before.

**Concurrent payments of one key (TB.3d, 2026-12-27; `apps/api/src/key-turns.ts`).** The ledger view carries a `version` (the key's newest row). `recordPayment` takes a per-key advisory lock for its own statements only and refuses (`stale`) when another payment was counted since that version; the API then reads the ledger and judges the payment again, one at a time per key in this process, at most 4 more times, then 503 `ledger_busy` and no verdict. So two payments checked together cannot both pass a cap, across instances too. An owner approval is used once however often its payment is judged again.

**Approaching-limit alert (TB.24g-4, 2026-12-27; `apps/api/src/cap-alert.ts`, migration 17 `x402_cap_alerts`).** `core.x402.caps[].alertAtPercent` (1 to 100, null: off, the templates leave it off) is the share of `perDay` at which the key's owner is e-mailed. After an allowed payment is counted, the key's last 24 hours in that asset, this payment included, are compared with it; the first crossing claims the one alert per key, asset and 24 hours and sends it to the confirmed approval address. It runs beside the answer: it never delays or changes a verdict. A send that fails takes the claim back, so the next payment tries again. Off without a mail service or `BARET_PUBLIC_URL`.

**Owner approvals (TB.24g; `apps/api/src/approvals.ts`, `packages/store/src/x402-approvals.ts`, migration 14 `x402_approvals`).** A payment above the owner's `core.x402.caps[].approveAbove` is `X402_APPROVAL_REQUIRED` (blocks). The agent opens a request (`POST /v1/approvals`); the terms it covers are the chain, asset, payee (lower-cased), amount, the site's origin and the scheme, kept with their SHA-256. The owner decides through the link within 15 minutes. When `/v1/analyze` of the same managed key carries `payment.approval` and the store holds an approved, unused approval of that key for exactly these terms, decided less than 15 minutes ago, the API tells the engine (`approved`), which then leaves out `X402_APPROVAL_REQUIRED`; a verdict that is not blocked uses the approval (single use; a request that loses the race gets 409 `approval_used`, one that cannot use it 503) and lists the source `owner-approval`. An approval that cannot be read is not an approval. The notifier (TB.24g-2, `apps/api/src/owner-mail.ts`) e-mails the link `<site>/approve#<token>` (the token in the fragment, so it reaches no server log) with the terms in the asset's units to the confirmed approval address of the account that owns the key (`accounts.approval_email`, migration 15 `owner_emails`, set only through `PUT /v1/account/approval-email` and its confirmation link). A key with no account or no confirmed address, no mail service (`BARET_ZEPTOMAIL_TOKEN`) or a failed send answers 503 `approval_unavailable` and the request lapses. Delivery is ZeptoMail's HTTP API: SMTP is closed on the free Render plan. The words are `@baret/content` `email`. A new account also gets one welcome e-mail at the address its sign-in provider verified (ADR-0026; a failed send never fails the sign-in). `pnpm --filter @baret/api mail-samples <to>` (`apps/api/src/mail-cli.ts`) sends one of each e-mail with sample values, marked `[Sample]`, for reading the copy in a real inbox; it needs `BARET_ZEPTOMAIL_TOKEN` in the shell or `apps/api/.env`. The links open site pages (TB.24g-2b, `docs/architecture/frontend.md`): `/account/confirm-email` and `/approve`.

**Dashboard reads (TF.25; `apps/api/src/dashboard.ts`, `packages/store/src/account-activity.ts`).** Every query starts from the account's id, so naming another account's key reaches nothing. Answers are `cache-control: private, no-store`. `budgets` has one entry per chain and asset: what Baret allowed in the last hour, 24 hours and 30 days (rolling, the windows the caps use) beside the bound policy's `perTx`, `perHour`, `perDay`, `approveAbove` and `alertAtPercent`. Amounts are base units from the x402 ledger: allowed, not settled. A stored policy that does not parse is `rules[].readable: false`, never "no limits". `approvals` holds the newest 30 requests, waiting ones first. `usage_daily` counts how checks ended and when the newest was (migration 18: `cautions`, `blocks`, `last_at`); a day before the migration has `NULL`, and `blocked30d` is `null` when no outcome of the window was counted, so for the first 30 days after it the counts are too low. These are counts, never checks: a key's list of checks waits for TP.13 (TF.11).

**Check log (TP.5, ADR-0016 §3).** Every `POST /v1/analyze` call, whatever its answer, is written to `check_log` after the answer is sent; a failed write is logged and never changes or delays a verdict. On in every environment with a store (ADR-0037). Once a day the API erases client IPs older than 90 days (`erased`) and deletes records older than 12 months with their reviews (`apps/api/src/prune.ts`, `pruneCheckLog` in `packages/store/src/check-log.ts`). A row holds:

| Column | What |
|---|---|
| `at`, `duration_ms`, `request_id`, `engine_version` | when, how long the answer took, Fastify's request id, the engine that answered |
| `caller`, `key_id` | `owner` / `managed` / `anonymous`; the managed key's id |
| `status`, `decision` | the HTTP status; the verdict's decision when it is 200 |
| `chain` | the body's `chain` as sent (may be one the API does not serve) |
| `client_ip`, `user_agent`, `origin` | the client as `clientOf` resolves it (the same trust rules as the rate limit), raw (owner, 2026-11-29); the two headers as sent |
| `request`, `response` | the body as received and the answer as sent (verdict or error envelope), as JSON; NUL characters become U+FFFD so a hostile body is still kept |

What the check log keeps is also stated to the public in the privacy policy (`packages/content/src/web/legal.content.ts`, `/privacy`): a change here changes it in the same PR.

**What the data can feed (TP.6).** `pnpm --filter @baret/api data [days] [--json]` (`apps/api/src/data-cli.ts`, `packages/store/src/data-report.ts`) prints what the log holds: calls, distinct clients and keys, status, caller, verdicts per chain and decision, finding codes (and how often they blocked), the addresses findings named (`recipient`, `contract`, `address`, `spender`, `operator`) with their codes, user agents, origins, calls per day. Counts only; no client IP is printed. It does not migrate (since 2026-12-03): the deployed API owns the schema, and a schema newer than the API's turns the API's store off (ADR-0017).

**Reviewing verdicts (TP.22).** Every logged verdict can be checked by hand and labelled, so "Baret answered" is not taken for "Baret was right". `pnpm --filter @baret/api review` (`apps/api/src/review-cli.ts`, `packages/store/src/review.ts`, migration 10 `check_review`):

| Command | What it does |
|---|---|
| `list [days] [--unreviewed] [--chain c] [--decision d] [--no-owner] [--limit n] [--full]` | one JSON line per logged check, newest first: request id, time, caller kind, status, chain, decision, the request, each finding with its values and details, sources, the review if any. Never the client IP, user agent or key |
| `mark <requestId> <label> [--expect safe\|caution\|blocked] [--note text]` | records the review: `correct`, `false_positive` (warned or blocked something fine), `false_negative` (passed or under-rated something harmful), `wrong_reason` (right decision, wrong finding or explanation), `unclear`. A new review replaces the old one; an unknown request id is refused |
| `stats [days]` | verdicts (status 200) and how many are reviewed, the share labelled `correct`, labels per decision and per finding code |
| `replay [days] --api <url> [--limit n]` | sends each logged request to an API again and prints `same` or `CHANGED` (decision or finding codes), with the review beside it: after a fix, the cases reviewed wrong should change and the ones reviewed correct should not. Chain state has moved since, so a change is a lead, not proof. Sends `BARET_REPLAY_API_KEY` (an owner key) when set, so replays stay out of the threat feed |

It does not migrate either. Checked 2026-12-03: the API (`src/main.ts`) against a local Postgres took 17 checks (Monad testnet, NEAR testnet), which `list`, `mark`, `stats` and `replay` (15 of 15 unchanged) read back.

**Benchmark (TP.23).** The protocol around it (labelling rules, held-out set, fingerprints, the three-way confusion matrix with Wilson intervals) is `docs/architecture/benchmark.md` (Baret Bench, TB.15). Real transactions, each with the answer a person expects, sent through an API and scored, so accuracy is measured on cases with a known answer, not on Baret's own word. Cases: `apps/api/benchmark/cases.json` (id, chain, `benign` or `harmful`, title, why, the expected decisions, codes the verdict must and must not name, the `/v1/analyze` body). Mainnet where Baret serves the chain (NEAR, Ethereum, Base, Monad), testnet otherwise; real contracts and real accounts, never Baret's demo sites' flows. `pnpm --filter @baret/api benchmark [--api url] [--only prefix] [--out report.json] [--strict]` (`apps/api/src/benchmark-cli.ts`, scoring in `apps/api/src/benchmark.ts`): a decision stricter than expected is `false_positive`, a laxer one `false_negative`, the right decision with a missing or forbidden code `wrong_reason`; chains the API does not serve are skipped. Calls carry the user agent `baret-benchmark`; the threat feed leaves out every `baret-…` agent (also the verify scripts' `baret-verify`), so Baret's own checks are never sold as intelligence (TP.21). `review import <report.json>` records each scored verdict as the review of its logged check (the expected decision: the nearest one the case allows). Daily against staging: `.github/workflows/benchmark.yml`. First run 2026-12-03 (local API, real chains): NEAR mainnet 8 of 8 and Monad testnet 7 of 7 correct after one fix; Ethereum's 11 cases waited for the RPC (11/11 on 2026-12-05). 2026-12-07, after staging moved to QuickNode: 36/36 against staging; Monad mainnet's 11 cases (TP.26) 11/11 against a local API on the public Monad RPC. The fix: FastNEAR leaves `txs_count` out of a resumed page, which made every first-payment check of a signer with more than 200 transactions answer `COUNTERPARTY_HISTORY_UNAVAILABLE` (`docs/chains/near.md`).

| Data | Could feed |
|---|---|
| Addresses named by blocking findings, with codes, chains and counts | reputation lookup (TP.8), threat feed (TP.12) |
| Finding codes per chain over time | threat reports (PRODUCT.md §4), detector tuning |
| Verdicts per chain and decision, calls per day | traction numbers for grants and investors |
| User agents, origins, keys | who integrates Baret and how (sales, pilots) |
| Full requests and verdicts | replaying a detector change against real traffic; incident analysis |
| Client IPs | distinct-client counts only; the most legally sensitive field (TP.13) | Rate limits stay in memory until there is more than one instance. Audit history comes from indexers, never from the API's memory.

## 7. Threat data (TP.12)

The data product (`docs/PRODUCT.md` §4, "Threat feed", "Threat reports"): what customers' checks flagged, drawn from the check log on each request. Code: `apps/api/src/threats.ts`, `packages/store/src/threats.ts`, the taxonomy in `packages/core/src/threats.ts`.

**Taxonomy.** A finding is a threat indicator only if its code is in `THREAT_INDICATORS`, and only the value under that code's key is the indicator. Precision over recall: codes that honest transactions also raise (an unlimited approval to a DEX router, an NFT operator for a marketplace, an ownership transfer), policy thresholds and missing-data codes are left out.

| Class | Code → indicator key | Curated |
|---|---|---|
| `blocklisted` | `KNOWN_MALICIOUS_ADDRESS` → `address` | yes |
| `reported` | `COUNTERPARTY_REPORTED` → `address`; `RISKY_CONTRACT_INTERACTION` → `contract` | yes |
| `address-poisoning` | `LOOKALIKE_ADDRESS` → `address` (the copy, not the address it imitates) | no |
| `allowance-phishing` | `APPROVAL_TO_WALLET` → `spender` (never `contract`: that is the victim's token) | no |
| `drainer` | `VALUE_KEPT_BY_UNKNOWN_CONTRACT` → `contract` | no |
| `delegation-phishing` | `ACCOUNT_CODE_DELEGATION` → `contract` (EIP-7702) | no |
| `payment-redirect` | `X402_DESTINATION_MISMATCH` → `actual`; `INTENTS_RECIPIENT_MISMATCH` → `recipient`; `INTENTS_QUOTE_UNVERIFIED` → `address` | no |
| `scam-token` | `TOKEN_LABEL_INSTRUCTIONS` → `contract` (a token whose symbol is a link or a call to act, TB.5) | no |

**What counts.** Answered calls (200) whose indicator value looks like an address (`^[A-Za-z0-9._:-]{3,200}$`, so "no recipient" is not one). Left out: owner-key calls (Baret's own tests and checks) and calls whose `Origin` is one of Baret's sites (`BARET_CORS_ORIGINS` and `BARET_PUBLIC_URL`: the demo sites' staged attacks are not intelligence). An owner key may add `include=own` to see everything, to show the format with demo data. Addresses are grouped case-insensitively per chain; the first spelling seen is shown.

**Confidence.** `high`: a curated code named it, or at least 3 distinct callers did; `medium`: 2 callers; `low`: 1. Distinct callers (managed keys, or client IPs for open calls) are what makes one caller's made-up transactions weigh little; a caller with many IPs can still inflate it, which is why `seen.callers` is shown.

**`GET /v1/threats`.** Query: `chain` (CAIP-2), `class` and `code` (comma lists; an indicator matches if any of its codes is in either), `since` (ISO 8601 with offset), `minConfidence` (`low` / `medium` / `high`), `limit` (1–1000, default 100), `cursor`, `format` (`json` default, `ndjson`, `csv`), `include=own` (owner keys). Unknown parameters → 400 with `details.path`. Answer: `{ indicators: [{ chain, address, classes, confidence, seen: { named, blocking, callers, firstSeen, lastSeen }, codes: [{ code, class, named, blocking }] }], nextCursor }`, newest `lastSeen` first; pass `nextCursor` back as `cursor` until it is null. NDJSON (one indicator a line) and CSV (`chain,address,confidence,classes,codes,named,blocking,callers,first_seen,last_seen`, lists joined by `|`, a leading `= + - @` neutralised against spreadsheet formulas) carry the cursor in `x-next-cursor`. `cache-control: private, max-age=60`.

**`GET /v1/threats/stats`.** `days` (1–365, default 30), `chain`, `include=own`. Answer: `{ days, since, until, findings, indicators, byClass: [{ class, findings, codes }], byCode: [{ code, class, findings, indicators }], byChain: [{ chain, findings, indicators }], perDay: [{ day, code, class, findings }] }` (UTC days).

**Access.** An owner key, or a managed key whose plan has `threat_feed` (migration 8: `unlimited` yes, `free` no → 403 `plan_required`). No key → 401. No store → 503 `store_unavailable`. Reads by managed keys are counted in `lookup_daily` (TP.8b), shown in `/v1/usage` and `keys usage`; no quota yet.

**What leaves the database.** A public chain address or contract, the codes that flagged it, counts and dates. Never a request, a key, a client IP, a user agent or an origin; this matches the privacy policy ("Addresses and contracts that checks flag may be shared or sold as threat data"). Selling it to an outside customer still waits for the privacy review (TP.13).

**Cost.** Each request aggregates the check log; fine for the current volume. When it is not, a periodic materialised table replaces the query, same answer.

## 8. Not built yet

Every route from phase 2 on (`/v1/policy/draft`, `/v1/audit/*`, `/mcp`, batch), billing (TP.10), quotas and prices for data reads (TP.8b, D13), a shared store for rate limits (Redis, when there is more than one instance).
