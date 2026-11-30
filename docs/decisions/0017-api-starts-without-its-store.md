# 0017 — The API starts without its store

Status: Accepted
Date: 2026-12-01
Deciders: Ezgin (owner), 2026-12-01
Supersedes: the start-up rule of ADR-0016 (a failed migration stopped the boot)

## Context

ADR-0016 made a failed migration stop the API's boot, so the API would never serve on a schema it does not know. On 2026-11-30 the owner deleted the staging database (its password had leaked into a chat) before pointing `DATABASE_URL` at the new one. The service restarted, could not reach the old database, exited, and kept restarting: every route went down for several minutes, `/health`, the web app's demos and the NEAR panel included, although none of them needs the store.

## Decision

1. The API starts whether or not its database answers. The store is **ready** only once its migrations have run (`apps/api/src/store-gate.ts`).
2. Until it is ready:
   - a managed key is answered 503 `store_unavailable`, never let through (unchanged, fail-closed); owner keys and open calls keep working;
   - `/v1/usage` answers 503; usage counting and the check log are skipped;
   - `/health/ready` answers 503 with `store: "unreachable"`; `/health` answers 200.
3. Migrations are retried every 30 seconds until they pass, then the store is used without a restart.
4. A schema the code does not know (the database is ahead of the code, or a migration was renamed: `MigrationError`) is not retried and the store stays off: serving on an unknown schema stays impossible, as ADR-0016 wanted.

## Consequences

- A database outage at start-up costs the managed-key customers only, not the whole API.
- Checks made while the store is down are not logged and not counted: the check log and usage have gaps for that window. Billing must not assume the counters are complete.
- An operator learns about the outage from `/health/ready` and one log line (`store unreachable: serving without it`), not from a crashing service.

## Alternatives considered

- **Keep ADR-0016's rule** (stop the boot): one database problem takes down every route.
- **Start without the store and never retry**: a database that comes back a minute later would need a restart.
