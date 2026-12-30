# External providers

Status: **planned**
Last verified: 2026-11-07

External data and model services, all **optional** and behind interfaces in `packages/providers` (ADR-0005). The rule: a provider that is not configured is `skipped`; one that fails is `unavailable`; either way only the policy rules that needed it fail (closed). The product must work, with lower coverage, with every provider off.

## 1. Interfaces

| Interface | Answers | Keyed by |
|---|---|---|
| `ReputationSource` | `malicious` / trust level (`new`, `known`, `trusted`) / labels | CAIP-10 |
| `ComplianceSource` | credential present, expiry, tier, country | CAIP-10 |
| `PriceSource` | USD price of an asset (for loss % across assets) | CAIP-19 |
| `IndexerSource` | vault / payment / reputation history | CAIP-10 |
| `LlmClient` | schema-checked JSON answers; tool-using agent loop | — |

## 2. Implementations and their fate

| Provider | Interface | Chains | Legacy | v1? |
|---|---|---|---|---|
| Baret `ReputationRegistry` (on chain) | Reputation | EVM | Metropolis | yes (EVM) |
| Public threat feeds (e.g. ScamSniffer list) | Reputation | EVM | Metropolis (via CRE) | yes: lists whose licence allows it are committed in `packages/chains/reported` (OFAC SDN); others are fetched by the API into its store and served from memory (`apps/api/src/reported-feed.ts`, ADR-0025; ScamSniffer, GPL-3.0, since 2026-12-11); CRE oracle in backlog |
| Nansen | Reputation | EVM (Nansen-covered chains) | Metropolis | yes, optional, daily budget |
| StellarExpert public directory (MIT) | Reputation | Stellar | Baret-Stellar | yes: the accounts tagged `malicious`, committed in `packages/chains/reported` (ADR-0032) |
| Horizon (SDF, no key) | Payment history | Stellar | — | yes: the user's latest 200 payments, for the look-alike check (ADR-0032) |
| Cleanverse | Compliance | EVM (Monad) | Metropolis | optional |
| Envio HyperIndex | Indexer | EVM | Metropolis | yes (Monad first) |
| Any OpenAI-compatible model (Cloudflare Workers AI for now) | LLM | — | new (`apps/api/src/explain.ts`) | **built** for `/v1/explain` (ADR-0034), off until its key is set; policy draft later |
| Dynamic (MPC server wallet) | agent signer | EVM | Metropolis | backlog |
| Mera (passkey smart account) | wallet | Monad | Metropolis | backlog |

Every provider's env variables are listed in `docs/operations/environments.md`; every paid one has a daily budget variable and appears in `/health/ready`.
