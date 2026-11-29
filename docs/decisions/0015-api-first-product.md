# 0015 — Baret is sold as an API first; the extension waits

Status: Accepted
Date: 2026-11-29
Deciders: Ezgin (owner), 2026-11-29

## Context

`docs/PRODUCT.md` (2026-11-07) already made businesses the payers: a wallet and platform licence, developer plans and pay per check for agents. The extension was there as the free showcase, the distribution and a source of threat data, and Phase 2 planned to port it (T2.3) before any paid API work (Phase 6).

A wallet extension is the most expensive surface for a one-person team: key handling that must be reviewed (T6.1), store listings (T6.5), user support, and per-family wallet code (T2.2, T3.3, T4.4). None of it is what a paying customer buys. What they buy is the check (`/v1/analyze`), the SDK (`@baret/guard`) and, for agent platforms, the on-chain spend limit. Those already run on staging for EVM and NEAR.

## Decision

1. **The product is the API.** The order of work is: managed API keys and usage metering, a check log (ADR-0016), plan limits, self-serve keys, billing, x402 pay per check, then data products built on the check log (reputation lookups, a threat feed). The plan is `TASKS.md` → "Phase P — API SaaS".
2. **The extension moves to Later.** T2.3, the extension parts of T2.6 and T2.9, T3.4, T4.4's provider and T6.5 wait. ADR-0004 (one multichain wallet from one seed) stays accepted: it says how the wallet is built when it is built, not when.
3. **Data is a product line.** Indicators derived from checks (flagged addresses and contracts, finding codes, evidence) may be sold as reputation lookups and a threat feed. A customer's raw requests are never sold.
4. **Services stay inside the API.** Custom detectors and rules, integration help and incident analysis are sold to licence customers on the same engine; no separate codebase.

## Consequences

- Phase 2's remaining web work narrows to what an API customer needs: developer docs, pricing, keys and usage (T2.4's `/docs`, then TP.9). `/install` waits with the extension.
- The extension was a planned source of threat data; until it returns, the data comes only from API customers, the SDK and Baret's own agents.
- Revenue lines and their state are tracked in `docs/PRODUCT.md` §4.
- Investor milestones that name the extension (hub repo) need the owner's update there; this repository does not hold them.

## Alternatives considered

- **Keep the extension first** (the Phase 2 order): the largest cost before the first paying customer, and not what that customer buys.
- **Drop the extension for good**: closes a distribution channel and a data source that may matter once the API pays for itself; moving it to Later keeps the option at no cost.
