# 0023 — Baret keeps the x402 ledger of a managed key

Status: Accepted
Date: 2026-12-09
Deciders: Ezgin (owner)

## Context
x402 caps per hour and per day (`core.x402.caps`) are computed from `payment.spendHistory`, which the caller sends. The caller is the agent the caps protect against: a compromised or confused agent can send an empty history and pay its full daily cap again and again. Baret also had no notion of "a payee this agent never paid", which is where a hostile 402 points (TB.3, `docs/STRATEGY.md` pillar 2).

## Decision
1. **For a managed API key, Baret keeps the ledger** (`x402_ledger` in the store, ADR-0016). Every x402 payment Baret answers with `safe` or `caution` is recorded for the key: chain, asset, payee (lower-cased; every family's address form is case-insensitive or single-case), amount asked, origin, request id. A retry of the same request (same chain and payload, SHA-256) is recorded once. A blocked payment is not recorded.
2. **The caps read the ledger, not the caller.** When the ledger is in use, the request's `spendHistory` is ignored and the verdict lists the source `payment-ledger`. Recording what Baret allowed, not what settled, can only over-count: the caps tighten, never loosen.
3. **A first payment to a payee is a warning**, `X402_NEW_PAYEE`: the key never paid this payee on this network, and the owner did not pin it for the site (`core.x402.merchants`). `caution` under Balanced and Permissive; blocked under Strict, where an agent pays only pinned or already-paid payees.
4. **Fail-closed.** The ledger is read before the analysis and written before the answer. When it cannot be read, the history is missing (`X402_SPEND_HISTORY_UNAVAILABLE` where caps are set) and the payee counts as new. When the record cannot be written, the API answers 503 `store_unavailable` and no verdict: an allowed payment Baret cannot count is not allowed.
5. **Who it applies to.** Managed keys only. Owner keys and anonymous calls (the benchmark, the open demo) keep today's behaviour: stateless, caller history.

## Consequences
- Verdicts for a managed key now depend on that key's past x402 verdicts: the same request can be `caution` the first time and `safe` later.
- Two concurrent checks of one key could both pass a cap before either was recorded. Closed 2026-12-27 (TB.3d): a payment judged before another one was counted is judged again (`docs/architecture/api.md` §6).
- The budget is still the policy the request carries: an agent that sends a looser policy loosens its own caps. Binding the owner's policy to a key is TB.3c.
- The ledger is personal payment data: it follows the check log's privacy review (TP.13) and is never part of a data product.
