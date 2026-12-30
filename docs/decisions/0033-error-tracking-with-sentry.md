# 0033 — The API reports its errors to Sentry, without their words

Status: Accepted (owner, 2026-12-30)
Date: 2026-12-30
Deciders: Ezgin (owner)

## Context
An error in the API was only a line in Render's log, seen when somebody looked (T6.2). Baret has $5,000 of Sentry for Startups credit, valid for one year from 2026-12-16.

An API error is not harmless text. An RPC client's error quotes the node's URL, which holds the access token, and the request body, which is a customer's transaction. The privacy review (TP.13) is open.

## Decision
1. **The API sends its errors to Sentry when `SENTRY_DSN` is set.** Empty (the default): nothing is sent, and nothing else changes.
2. **One hook on the logger.** Whatever the API logs at `warn` or above with an `err` is reported (`apps/api/src/error-tracking.ts`), and so is a crash. No call site names Sentry.
3. **An event is built from a fixed list of fields**: the error's class, code and causes' classes, the stack's frames, our own fixed log text, the chain, route pattern, method, source, provider and request id. The SDK adds the environment, the release, the Node version and an event id. The error's own message, the body, the URL, headers, addresses, IP addresses, the server's name and API keys are never sent. Sentry itself still shows the place an event came from (seen on 2026-12-30): that is our server's, since callers never connect to Sentry.
4. **One event per kind of error a minute**, per instance, so an outage cannot spend the month's quota.
5. **A client of its own, not `Sentry.init`**: no automatic capture of requests, console lines or outgoing calls. Tracing, logs and Session Replay stay off.
6. **A failure of the tracker never changes an answer or hides a log line.**

## Consequences
- An event says what failed and where; the details stay in Render's log, found by the request id.
- A stack names the function and its line in the bundle (`dist/main.js`), not the TypeScript file. The bundle is not minified, so the names are readable; mapping the lines would need the source maps loaded in the API or uploaded.
- A new log field is not sent until it is added to the list, on purpose.
- When the credit ends (2026-12-16 + 1 year) the plan renews on the owner's card unless it is cancelled first.
- The web app is not covered. Its privacy page says it loads no tracking scripts, so a browser SDK needs its own change there (TASKS.md).

## Alternatives considered
- **`Sentry.init` with a filter (`beforeSend`).** Rejected: it collects first and removes known secrets after, so an unknown one passes.
- **Only Render's log.** Rejected: nobody is told, and errors are not grouped.
