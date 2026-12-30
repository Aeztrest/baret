# 0033 — Income is the API subscription and the threat feed

Status: Accepted (owner, 2026-12-30)
Date: 2026-12-30
Deciders: Ezgin (owner)

## Context

ADR-0015 made the API the product and listed x402 pay per check among its income, with the chain it settles on still open (D7). It had no buyer, needed a settlement chain, a receiving wallet and its accounting, and the owner was not sure of it.

## Decision

1. **Two lines carry the income below the yearly licence: a monthly API subscription, and the threat feed** (attack types seen and the addresses behind them, TP.12). Pay per check over x402 is dropped (TP.11, D7). This replaces that part of ADR-0015; the rest of it stands.
2. **Billing goes through Paddle** (D12), as merchant of record.
3. **A plan's price covers what it can cost.** With every check used, at least a third of the price is left after the nodes and Paddle. The plans and the sums are in `docs/PRODUCT.md` §4 (D13) and are rows of `plans` (migration 19).
4. **At the limit the API answers 429.** No overage bill.
5. The data rule stays: what is sold is derived from checks, never a customer's request.

## Consequences

- Baret still checks x402 payments for its customers; it only stops charging that way itself.
- An agent without an account cannot buy a check. Its owner takes a key, Free included.
- Nothing is sold until limits count per account (TP.7b), Paddle has accepted the seller (TP.10) and, for the feed, the privacy review is done (TP.13).
- The threat feed has value only with traffic, so Free stays large enough to bring it.

## Alternatives considered

- **Keep pay per check beside the plans.** A second way to pay to build, secure and account for, with no customer asking.
- **Overage billing.** More income from heavy use, and a bill nobody chose. It can be added later as something the customer turns on.
