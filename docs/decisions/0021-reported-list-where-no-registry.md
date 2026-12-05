# 0021 — A reported list where no registry is deployed; well-known contracts are data

Status: Accepted
Date: 2026-12-05
Deciders: Ezgin (owner)

## Context
The benchmark (TP.23) ran its 11 Ethereum mainnet cases on 2026-12-05. Every harmful case was blocked, and so was every benign one, a plain ETH transfer from one known wallet to another included. Two causes:

1. **The blocklist rules read Baret's on-chain ReputationRegistry**, deployed on Monad testnet only. On Ethereum, Base and Monad mainnet there is no registry, so the source was `null`; the reputation detector treated "no source" the same as "source down" and failed closed with `REPUTATION_DATA_UNAVAILABLE` (D-017). Every request on those chains was blocked under Balanced and Strict, whatever it did, so the harmful results proved nothing either.
2. **Contracts most users call were unknown.** Only Baret's deployments, the listed demo contracts and the chain's USDC counted as known. WETH, Permit2 and Uniswap's UniversalRouter raised `UNKNOWN_CONTRACT_EXPOSURE`, and a WETH deposit raised `VALUE_KEPT_BY_UNKNOWN_CONTRACT` (its `Deposit` event is not a `Transfer`, so nothing seemed to come back). The chain schema already said the wrapped native token is treated as known; the EVM composition did not do it.

## Decision
1. **Where no ReputationRegistry is deployed, the blocklist source is Baret's reported list**, kept as data in `packages/chains` (showcase entries marked `reported`, as NEAR already does). It answers from memory and never fails; a listed address is a blocklist entry (severity 4) with its reason code. The verdict's sources name it `reported-list`, so a reader sees which list was checked.
2. **A source that is configured and does not answer still fails closed.** The on-chain registry, where it is deployed, is unchanged: an unreachable registry still blocks.
3. **Well-known third-party contracts are data.** A chain file may list `wellKnown` contracts (name, address, source, date its code was seen on chain). With the wrapped native token they join the known contracts. Calling one is not an unknown-contract exposure; what the call does (an approval, a transfer, a lookalike) is still checked.

## Consequences
- Ethereum benchmark after the change: 10 of 11 correct on real mainnet state; the eleventh (a bounded approval to Permit2) got `caution` with `APPROVAL_GRANTED` alone, which is how Baret shows every approval, so the case now accepts `safe` or `caution`.
- The reported lists for Ethereum and Base are empty today: on those chains the blocklist catches nothing until sourced entries are added (TP.23, real reported drainers with a public source each). The other checks (approvals, permits, lookalikes, fresh wallets, simulation) do not depend on it.
- Adding a contract to `wellKnown` is a vouch: each entry needs a source and an on-chain check, and a review like any data change.

## Alternatives considered
- **Deploy the ReputationRegistry on every mainnet.** Rejected for now: mainnet gas for a contract that would start empty, so it would look like protection while giving none. Revisit when there is data to write to it.
- **Leave it as it was.** Rejected: Baret blocked everything on every chain without a registry, so it could neither explain nor allow a single transaction there.
- **Skip the blocklist silently where there is no registry.** Rejected: the verdict would not say what was checked. The reported list is a real, named source.
