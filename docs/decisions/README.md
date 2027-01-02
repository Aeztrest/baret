# Architecture decisions (ADRs)

Status: **live**
Last verified: 2026-11-07

One file per decision: `NNNN-short-title.md`. An ADR is never edited to reverse it; a new ADR supersedes it and both link to each other. `pnpm docs:check` fails if an ADR file is missing from this table.

**Status values:** `Proposed` (written, waiting for the owner), `Accepted`, `Superseded by NNNN`, `Rejected`.

| ADR | Title | Status |
|---|---|---|
| [0001](0001-clean-repository.md) | A new clean repository; legacy repos are sources | Accepted |
| [0002](0002-caip-identifiers.md) | CAIP-2 / CAIP-10 / CAIP-19 identifiers | Accepted |
| [0003](0003-engine-and-family-adapters.md) | One chain-agnostic engine, one adapter per chain family | Accepted |
| [0004](0004-one-multichain-wallet.md) | One multichain wallet from one seed | Accepted |
| [0005](0005-optional-providers.md) | External providers are optional and ported selectively | Accepted |
| [0006](0006-unified-codes-and-policy-v2.md) | Unified finding codes and GuardPolicy v2 | Accepted |
| [0007](0007-english-in-repository.md) | English in the repository | Accepted |
| [0008](0008-hosting-and-environments.md) | Vercel + Render + GitHub Actions; `main` = staging, `release` = production | Accepted |
| [0009](0009-docs-as-code.md) | Docs as code, enforced by CI and a session hook | Accepted |
| [0010](0010-demo-packages-per-family.md) | Demo sites keep their chain code in a demo package per family | Accepted |
| [0011](0011-near-family.md) | NEAR is a chain family, built first for the NEAR HACKATHON | Accepted (point 5's licence superseded by 0012) |
| [0012](0012-mit-license.md) | The whole repository is MIT | Accepted |
| [0013](0013-agent-market-webhook-in-the-api.md) | Agent Market hires are answered by a webhook in the API | Accepted |
| [0014](0014-near-mainnet-demo.md) | The NEAR demo also runs on mainnet, with tiny limits | Accepted |
| [0015](0015-api-first-product.md) | Baret is sold as an API first; the extension waits | Accepted |
| [0016](0016-postgres-store-and-check-log.md) | Render Postgres is the API's store; every check is logged | Accepted (start-up rule superseded by 0017) |
| [0017](0017-api-starts-without-its-store.md) | The API starts without its store | Accepted |
| [0018](0018-developer-accounts-with-github-sign-in.md) | Developers sign in with GitHub and manage their own keys | Accepted (§1 amended by 0019) |
| [0019](0019-google-sign-in-beside-github.md) | Google sign-in beside GitHub | Accepted |
| [0020](0020-chain-neutral-presentation.md) | No chain leads the product's presentation | Accepted (the footer link amended by 0031) |
| [0021](0021-reported-list-where-no-registry.md) | A reported list where no registry is deployed; well-known contracts are data | Accepted |
| [0022](0022-x402-mismatch-blocks-and-settlement-check.md) | An x402 payment that differs from its 402 blocks; an authorization is tried before it is signed | Accepted |
| [0023](0023-x402-ledger-kept-by-baret.md) | Baret keeps the x402 ledger of a managed key | Accepted |
| [0024](0024-policy-bound-to-a-key.md) | The owner's policy can be bound to a managed key | Accepted |
| [0025](0025-fetched-reported-lists.md) | Public lists the API fetches into its store | Accepted |
| [0026](0026-account-e-mail.md) | Account e-mail: a verified address from sign-in, and mail to owners | Accepted |
| [0027](0027-baret-attest.md) | Baret Attest: signed verdicts that a contract can enforce | Accepted |
| [0028](0028-remove-the-demo-sites.md) | The staged demo sites leave the web app | Accepted |
| [0029](0029-react-bits-components.md) | React Bits components in the web app, as copied source | Accepted |
| [0030](0030-dashboard-on-app-subdomain.md) | The dashboard lives on app.usebaret.com | Accepted |
| [0031](0031-integrations-and-chain-pages.md) | One integrations page, and a page for every chain | Accepted |
| [0032](0032-same-counterparty-checks-everywhere.md) | The same counterparty checks on every family | Accepted |
| [0033](0033-error-tracking-with-sentry.md) | The API reports its errors to Sentry, without their words | Accepted |
| [0034](0034-explanations-by-a-free-model.md) | Verdicts in plain words, by a free model that sees no request | Accepted |
| [0035](0035-owner-decides-approvals-on-the-dashboard.md) | The signed-in owner decides approvals on the dashboard | Accepted |
| [0036](0036-subscription-and-threat-feed.md) | Income is the API subscription and the threat feed | Accepted |
| [0037](0037-terms-acceptance-and-check-log-limits.md) | Accounts accept the terms, and production keeps the check log with limits | Accepted (supersedes ADR-0016 point 5) |
| [0038](0038-visitor-analytics-with-posthog.md) | Visitor analytics with PostHog, only after a yes | Accepted |
| [0039](0039-x402-from-the-evm-vault.md) | x402 payments out of the EVM vault, within its limits | Accepted |
| [0040](0040-adjustable-rules-and-live-checks.md) | A softer Strict, single rules by name, and a live view of the agents | Accepted |
| [0041](0041-plans-are-sold-through-paddle.md) | How plans are sold through Paddle | Accepted |

## Template

```markdown
# NNNN — Title

Status: Proposed | Accepted | Superseded by NNNN | Rejected
Date: YYYY-MM-DD
Deciders: …

## Context
What forces the decision; what the legacy repos did.

## Decision
What we do.

## Consequences
What gets easier, what gets harder, what we must now do (tasks).

## Alternatives considered
Each with why not.
```
