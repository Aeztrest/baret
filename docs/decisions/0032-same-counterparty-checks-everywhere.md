# 0032 — The same counterparty checks on every family

Status: Accepted (the owner asked on 2026-12-30 for every check on every chain)
Date: 2026-12-30
Deciders: Ezgin (owner)

## Context
The same request got a weaker look on some chains. Measured on 2026-12-30:
- **Stellar** had no look-alike check, no check for a brand new payee (a payment that creates an account came back `safe`), and an empty reported list.
- **NEAR** had no look-alike check.
- On both, three rules an owner can set were ignored without a word: `core.maxFee`, `core.minReputationTrust` and `core.compliance`. Hard rule 3 says a check that cannot run must block.
- NEAR's keyless nodes and its transaction index answer HTTP 429 after a burst, so checks ended in 503 or a Caution.

## Decision
1. **One pairing rule, one word per family for "looks the same".** `lookalikeFindings` in `@baret/core` decides which addresses are compared and what is reported; each adapter passes its own `looksAlike`: hex ends on EVM and for NEAR implicit accounts, base32 ends without the constant first letter on Stellar, characters that read alike in NEAR names.
2. **Rules without a source block.** `unreadRuleFindings` and `feeFindings` in `@baret/core` are used by the families that have no reputation or identity provider.
3. **A Stellar account is dated by its sequence number.** It starts at the creation ledger shifted 32 bits and only counts up, so the ledger entry Baret already reads gives the age, with no index. An account can look younger than it is, never older.
4. **Horizon is read for one thing:** the user's latest payments, for the look-alike check. Everything else stays on Stellar RPC. When it fails: `COUNTERPARTY_HISTORY_UNAVAILABLE`, a Caution.
5. **StellarExpert's public directory is Stellar's reported list.** 18,888 accounts and contracts tagged `malicious`, MIT, committed as `packages/chains/reported/stellar-expert.json` and rebuilt by the weekly workflow. Issuers are looked up as payees are, because most listed accounts issue scam assets.
6. **The lists have their own entry point,** `@baret/chains/reported`. They are over a megabyte, and only the engine reads them.
7. **Fallback nodes for NEAR and Stellar** are constants in the adapters (`NEAR_FALLBACK_RPC`, `STELLAR_FALLBACK_RPC`): public nodes that answer when the configured one is limited or down.

## Consequences
- The Strict template asks for a known payee (`minReputationTrust: "known"`). No reputation provider is connected, so Strict now blocks every payment on NEAR and Stellar, as it already did on EVM. It opens up when a provider is connected (T1.7). Superseded by ADR-0040: Strict no longer asks for it.
- `COUNTERPARTY_FIRST_PAYMENT` stays on NEAR only. It makes every first payment to anyone a Caution. On EVM and Stellar the history read is a window (24 hours; 200 payments), so "first" could not be claimed truthfully.
- What a chain does not have is not invented: Stellar has no unlimited token permits, EVM has no account merge. The table of codes per family is in `docs/architecture/engine.md` §4.
- The benchmark grew from 111 to 188 cases, so each EVM mainnet, NEAR and Stellar is held to the same attacks.
- An address wrongly tagged in the directory is fixed at the source, and is dropped here by the next weekly refresh.

## Alternatives considered
- **Fetching StellarExpert's list at run time** (as ScamSniffer's, ADR-0025). Tried and dropped: its API answered 429 after three reads, and a list that never loads blocks every Stellar verdict. The licence allows committing it.
- **Asking an index for a Stellar account's age.** Horizon keeps about a year, so an old idle account would look new.
- **A paid NEAR node first.** Still worth having for a busy customer; the fallbacks need no account.
