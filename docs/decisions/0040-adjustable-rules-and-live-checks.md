# 0040 — A softer Strict, single rules by name, and a live view of the agents

Status: Accepted
Date: 2027-01-02
Deciders: Ezgin (owner): Strict must not be this strict, people must be able to set how each rule works, and what connected agents do must be visible as it happens

## Context

- Strict asked for a known payee, a memo on every x402 payment, and turned every caution into a block. No reputation provider is connected, so it blocked every payment (ADR-0032). Measured on 2027-01-02 on the benchmark's ordinary transactions: 42 of 46 blocked.
- Changing one rule meant sending the whole policy: 31 rules, some in base units. The dashboard edits only the payment caps and sites.
- The dashboard showed allowed payments and daily counts. A blocked payment, a check with no verdict, or anything that is not an x402 payment was not visible.

## Decision

1. **Strict means tight limits, not impossible ones.** It keeps the lowest caps, the 10% loss limit, the lower gas limit and the block on unknown contracts and trustline removal. It no longer asks for a known payee or a memo, and a caution stays a caution. On the same transactions it blocks 10 of 46. Of 47 harmful ones (every third of the set) it blocks 43 and answers `caution` for the other 4 (a brand new payee, typed data of an unknown kind).
2. **A rule can be changed by its name.** `policyChanges` beside `policyTemplate` on `/v1/analyze`, and `changes` beside `template` when binding a policy to a key: `{ "core.maxLossPercent": 25, "evm.blockPermit": false }`. The names are the ones `firedRules` answers with. A list is replaced whole, because in some lists "empty" means "any". An unknown name or a value the rule does not take is 400.
3. **A bound policy still replaces everything the request says** (ADR-0024), `policyChanges` included.
4. **`GET /v1/account/checks`** shows an account the checks of its own keys as they happen, blocked and refused ones too, from the check log. It leaves out the client IP and the raw request. The page asks every few seconds with `after`; no stream is kept open, so it works through the site's proxy and after a restart.

## Consequences

- Policies already bound from the old Strict keep their rules: a bound policy is stored whole. A migrated v1 Strict keeps them too.
- `@baret/core` and `@baret/guard` carry the templates and the request type, so they need a new version.
- The live view is as fast as the page asks (seconds), and is empty when the API runs without its check log.

## Alternatives considered

- **Connect a reputation provider and leave Strict alone**: a paid service, and it would still turn every caution into a block.
- **Three states per rule (block, warn, ignore)**: off already means warn. Ignoring a finding would hide it from the person who signs.
- **Server-sent events**: a connection per open tab through the site's proxy, for a gain of two seconds.
