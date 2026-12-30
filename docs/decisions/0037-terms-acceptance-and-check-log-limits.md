# 0037 — Accounts accept the terms, and production keeps the check log with limits

Status: Accepted (supersedes point 5 of ADR-0016)
Date: 2026-12-30
Deciders: Ezgin (owner), 2026-12-30: attack data is collected in production, and signing up shows the KVKK notice with an acceptance

## Context

ADR-0016 point 5 kept the check log out of production until the privacy review (TP.13). Production opened on 2026-12-30, so what customers' checks flag was lost, and the threat feed is one of the two income lines (ADR-0036). Nothing recorded that an account had seen the terms or the privacy notice.

## Decision

1. **Production keeps the check log**, with the fields of ADR-0016 point 3.
2. **It has limits.** The client IP is erased after 90 days and the whole record, with its review, is deleted after 12 months. The API does it once a day (`apps/api/src/prune.ts`). `/privacy` states both limits, and a release that turns the log on goes out only after that page is live.
3. **An account accepts a version** of the terms and the notice before it can make a key: `POST /v1/account/terms`. Each acceptance is a row with its time (`terms_acceptances`), never changed. The version is `TERMS_VERSION` in `packages/content`; whoever changes the meaning of either text changes it, and everybody is asked again. Keys made before keep working.
4. The page words it as two things: having read the notice, and accepting the terms. A notice informs; it is not consent.

## Consequences

- The numbers 90 days and 12 months are Claude's proposal, not a lawyer's. TP.13 (the lawyer's review of both texts, the legal basis, the owner's details as data controller) stays open and can change them.
- An erased IP is the word `erased`, not NULL: the threat feed counts distinct callers, and it then counts old open calls as one caller, which lowers confidence and never raises it.
- Deleting an account's data on request is still done by hand.

## Alternatives considered

- **Keep only flagged addresses, no requests**: less to protect, but a wrong verdict could no longer be replayed or explained.
- **Hash the IP**: an IPv4 hash is reversed by trying them all, so it protects little and reads as more than it is.
- **Record the acceptance in the browser**: no proof, and an API call would pass without it.
