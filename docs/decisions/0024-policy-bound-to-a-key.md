# 0024 — The owner's policy can be bound to a managed key

Status: Accepted
Date: 2026-12-09
Deciders: Ezgin (owner)

## Context
Every `/v1/analyze` request carries its own `policy` or `policyTemplate`. For an agent this means the rules come from the party they are meant to restrain: a compromised or prompt-injected agent can send `permissive`, lift its x402 caps and drop its merchant pins (TB.3, ADR-0023). The owner needs rules the agent cannot change.

## Decision
1. **A policy can be bound to a managed key, per chain** (`api_key_policies`, migration 12). The owner binds it through the signed-in account routes (`GET /v1/account/keys/:id/policies`, `PUT /v1/account/keys/:id/policy` with a template, a full policy, or `null` to unbind) or the `keys policy` CLI. The agent holds only the API key, which cannot reach either.
2. **A bound policy replaces the request's.** A request with that key on that chain is judged by the bound policy; its own `policy` or `policyTemplate` is ignored, and the verdict lists the source `key-policy`. Without a bound policy, nothing changes.
3. **Fail-closed.** A bound policy that cannot be read, or no longer parses, gives no verdict (503 `store_unavailable`).
4. **Replace, not merge.** Letting a request tighten the bound policy (strictest field wins) was considered and left out: several fields use "empty means any" (`allowedMerchantOrigins`, `allowedCountries`), where a field-by-field merge can widen instead of tighten. A request that wants stricter rules can be sent with a key that has none bound.

## Consequences
- Budgets per agent: one key per agent, each with its bound caps, pins and ledger (ADR-0023).
- Integrators that send a template keep working; once the owner binds a policy their template is silently ignored (the `key-policy` source says so).
- The web dashboard has no editor yet: the routes exist, the page is a follow-up.
