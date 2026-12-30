# 0016 — Render Postgres is the API's store; every check is logged

Status: Accepted (the start-up rule, a failed migration stops the boot, is superseded by ADR-0017; point 5 by ADR-0037)
Date: 2026-11-29
Deciders: Ezgin (owner), 2026-11-29

## Context

The API keeps no state: API keys are a fixed list in `BARET_API_KEYS`, the rate limit is per IP in memory, and a verdict is forgotten once it is sent (`docs/architecture/api.md` §6). Selling the API (ADR-0015) needs keys per customer, usage per key, plan limits and, for the data products, a record of what was checked. Decision D6 in `TASKS.md` listed Render Key Value + Postgres, Upstash and Supabase.

## Decision

1. **One Render Postgres database per environment**, in the same region as the API (Frankfurt). It holds API keys, usage counters, plans and the check log. No Redis for now: rate limiting stays in memory until the API runs more than one instance (T6.2).
2. **Code:** a chain-agnostic `packages/store` owns the connection, the SQL migrations and a Zod schema for every row it reads. The API reaches it only through that package. `DATABASE_URL` enables it; without it the API runs as today (local development, tests), except where a feature needs it (managed keys in production).
3. **Every `/v1/analyze` call is logged** (owner, 2026-11-29: "keep everything for now; we will tune it for KVKK later"). A row holds the request body as received (transaction, policy, account, payment), the full verdict, the API key id, the chain, timings, the engine version, the user agent and the client IP as received (owner, 2026-11-29: raw, not hashed). The IP is the field with the most legal weight and the least threat-data value; TP.13 decides whether it stays.
4. **Fail-closed where it matters.** A store that cannot be read during key lookup answers 503 `store_unavailable`: a request is never let through unauthenticated. A check log write that fails does not change the verdict and does not delay it; the failure is logged and counted.
5. **Until the privacy review (TP.13), the check log is staging data only.** Production does not log checks, and no outside customer's traffic is logged, until the review has set what is kept, for how long, and what the terms and privacy policy say.

## Consequences

- `ARCHITECTURE.md` §6 changes: the server now stores requests, including the policy a caller sends.
- The owner creates and pays for the database on Render and sets `DATABASE_URL` (one per environment).
- `packages/store` tests run against PGlite (Postgres compiled to WebAssembly), directly and over the wire protocol through node-postgres, so CI and a laptop need no database server.
- Retention, deletion on request and the legal basis are open until TP.13; until then the log grows without a limit (staging traffic is small).

## Alternatives considered

- **Render Postgres + Key Value**: a second service for rate limits and caches that one instance does not need yet.
- **Supabase**: auth and a dashboard included, but a second vendor and its own client conventions; the API does not need its auth.
- **Upstash**: good for counters, weak for the relational data (keys, plans, logs) this needs.
- **Store indicators only, no raw requests**: lower legal risk; the owner chose to keep everything first and see what data is worth having (point 5 bounds the risk meanwhile).
