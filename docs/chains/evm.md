# EVM family

Status: **in progress** — simulation, effects and all detectors ported to `packages/chain-evm`; the analysis pipeline and the adapter object next (source: `Baret-Metropolis`; `Baret-GOAT` for chain-configurable EVM lessons)
Last verified: 2026-11-07

Package: `packages/chain-evm` (viem). Chains: `docs/chains/README.md`.

## 1. Engine side

| Step | How | Legacy file |
|---|---|---|
| pin | `eth_blockNumber`; every read at that block | `apps/server/src/application/analyze.ts` |
| decode | call request or signed raw tx (sender recovered; chain id checked; legacy tx without chain id refused); EIP-712 typed data | `simulation/decode.ts`, `simulation/abi.ts` |
| simulate | `eth_estimateGas` at the sender's gas price first, then `eth_call` + `debug_traceCall` (`callTracer`, `withLog`) with that price and limit (TB.1, below) | `simulation/priced.ts`, `simulation/trace.ts`, `simulation/reverts.ts` |
| effects | approvals / transfers / ownership from trace logs; from calldata when no trace or revert; from the message for typed data; EIP-1967 implementation slot for delegatecall sources | `analysis/effects.ts`, `analysis/context.ts` |
| family detectors | approvals detail (Permit2, Seaport, NFT operator), evm-danger (delegatecall, selfdestruct, EIP-7702), call to address without code | `risk/detectors/*.ts` |

**Address poisoning against the user's history (TP.19, `pipeline.ts` `paymentHistory`, `detectors/lookalike.ts`, 2026-12-08).** When a request names an address Baret does not vouch for, the pipeline reads the user's recent ERC-20 `Transfer` events in the tokens it does vouch for (the chain's USDC and well-known contracts) with two `eth_getLogs` calls, one per side, over at most 10 000 blocks ending at the pinned block. A node that refuses that range is asked again ten times smaller, down to 100 blocks, and the range that worked is kept (`rpc.ts` `tokenTransfers`); Monad's public RPC serves 100 blocks (about 40 s), publicnode 10 000 on Ethereum and Base (checked 2026-12-08). Range on QuickNode: not verified. Addresses the user sent a non-zero amount to are its past payees; an address in the request that shares at least 3 leading and 3 trailing hex characters (7 in all) with one is `LOOKALIKE_ADDRESS` with `imitates: "history"`. Fake tokens never count: one can emit a `Transfer` showing the user "paying" the poisoner. `planted: true` when the copy already sits in the history without being paid (a zero-value transfer "from" the user, or a transfer to the user): how poisoners plant it. A history that cannot be read is `COUNTERPARTY_HISTORY_UNAVAILABLE` (Caution), and the verdict lists the source `payment-history`. Not seen: native-coin transfers (no logs), payments older than the window, other tokens. Benchmark: `monad-usdc-to-history-lookalike` (a contract wallet that pays the same wallet several times a minute, sending to a copy that only the history reveals). The case depends on that payer staying active: when it stops, the case loses `LOOKALIKE_ADDRESS` and the benchmark shows a wrong reason, never a pass; pick a pair present in every sample over a day (2026-12-08: the first payer chosen stopped within hours)..

**Fresh payees, without a provider (`detectors/reputation.ts`, `pipeline.ts`).** Every wallet the request pays (a transfer from the user, an address that ends up with value, the 402's `payTo`) whose code was read and is empty is also read for its nonce (`eth_getTransactionCount`) and balance at the pinned block. Nonce 0 and balance 0, meaning it never sent or held anything, gives `REPUTATION_FRESH_ACCOUNT` (warning, `details.transactions` 0, `details.balance` "0"): a typo, or an address a prompt slipped in. When the reputation provider profiled the wallet, its own answer is used instead. A failed read gives `COUNTERPARTY_HISTORY_UNAVAILABLE` (warning), never a pass. Not covered: an address-poisoning copy of a wallet the user paid before. The look-alike check compares only with listed contracts, the user, the 402's payee and the request's own addresses, because Baret has no EVM transaction history (TASKS.md). Checked 2026-12-03 on Monad testnet through a local API: 0.01 MON to a new random address is Caution (it was Safe before); a payment to the demo merchant stays Safe; the 18 demo scenarios still agree, two of them now also naming the fresh wallet.

**Simulation at the real gas price (TB.1, 2026-12-08).** A node runs a plain `eth_call` at a gas price of zero, so a contract can tell it is being simulated (`tx.gasprice == 0`) and behave well only then (the "red pill" ZenGo reported in 2023). When the sender pays the fee, Baret first estimates gas at the transaction's own price (or the node's `eth_gasPrice`); the node caps that estimate at what the balance pays for. The call and the trace then run with that price and that limit. Checked 2026-12-08 on Ethereum (publicnode) and Monad (`rpc.monad.xyz`): code that returns `tx.gasprice` saw 0 without a price and the real price with one. When no limit is affordable at the price, and for relayed signatures (an EIP-3009 authorization, a call a message carries, whose relayer pays), the call runs without a price as before. Costs one more round trip before the call and the trace. Not done: simulating at the next block's number and timestamp (block overrides): provider support is not verified, and an override a node rejects would block every verdict (fail-closed).

**Stand-alone EIP-7702 authorizations and token labels (TB.5, 2026-12-09; `pipeline.ts`).** An `authorization` request is the tuple a wallet signs outside any transaction (`signer`, `address`, `chainId`, `nonce`); any relayer can send it later. A delegation to a contract is `ACCOUNT_CODE_DELEGATION` (blocked under every policy) with `details.standalone`, `anyChain` (chain 0: valid on every chain where the account exists), `chainId`, `nonce`; the delegate is also checked as a counterparty. A delegation to the zero address clears the account's code and passes. No delegate is trusted yet: a list of verified wallet delegates is TB.5a. A token whose `symbol()` reads like a message (`looksLikeInstructions`: longer than 24 characters, a link or domain, a call to act such as "claim" or "visit", control characters) is `TOKEN_LABEL_INSTRUCTIONS` and its symbol is replaced by the shortened address in every value and balance change, so the text never reaches the reader or an agent's prompt. Benchmark: `base-7702-any-chain`, `base-7702-revoke`; no live lure token is in the benchmark yet (unit tests only).

**personal_sign messages and sign-in (TB.4, 2026-12-09; `pipeline.ts`, `analysis/message.ts`).** A `message` request is what a dApp passes to `personal_sign`: text, or 0x hex of its bytes. Nothing runs on chain. Bytes that do not decode to readable UTF-8 text (a 32-byte hash, an encoded order) are blind signing: `SIGNATURE_NOT_UNDERSTOOD`, blocked under every policy, because a hash can stand for a transaction or a permit. Readable text that is a sign-in message (EIP-4361) is checked by the shared `signInFindings`: its domain line and `URI:` must be the request's `origin` (host and port), and its account line must be the signer. Other readable text has no finding. Benchmark: `base-siwe-same-site`, `base-siwe-other-site`, `base-personal-sign-hash`.

**x402 authorizations (ADR-0022).** A typed-data request whose primary type is `TransferWithAuthorization` or `ReceiveWithAuthorization` is tried before it is signed (`simulation/settlement.ts`): validity window, `authorizationState(payer, nonce)`, and `transfer(to, value)` from the payer with `eth_call`. A failure is `AUTHORIZATION_WOULD_FAIL` with `details.reason` and the token's revert reason.

**Blocklist source and known contracts (ADR-0021).** Where `deployments/<chain>.json` has a `ReputationRegistry`, the blocklist rules read it on chain; elsewhere they read Baret's reported list (showcase entries marked `reported`, `ReportedListSource`, named `reported-list` in the verdict's sources), which never fails. An unreachable registry still fails closed. Known contracts are Baret's deployments, listed demo contracts, the chain's USDC, its wrapped native token and its `wellKnown` entries (Permit2, Multicall3, Uniswap UniversalRouter on Ethereum and Base, each with a source and an on-chain check); calling one is not `UNKNOWN_CONTRACT_EXPOSURE`.

**Live signals (TP.8a, `packages/chain-evm/src/engine/signals.ts`).** `GET /v1/reputation` on an EVM chain reads, for one address now: Baret's ReputationRegistry (severity 3 and above `KNOWN_MALICIOUS_ADDRESS`, below it `RISKY_CONTRACT_INTERACTION`, with `details.registry`), the reputation provider when one is configured (flagged, `REPUTATION_FRESH_ACCOUNT`, `REPUTATION_WHALE_COUNTERPARTY`; fact `trustLevel`) and `eth_getCode` (fact `hasCode`). A source that is off is `skipped`, one that fails `unavailable`. 3 unit tests; not yet checked against a live chain through the deployed API.

Rules carried over from Metropolis decisions: "unlimited" starts at the largest uint96 (D-049); a delegatecall from a standard EIP-1967 proxy to its implementation is not reported; an exchange with a listed contract is not a loss (D-021); an unread signed message is never Safe (D-043/44).

## 2. Per-chain notes

| Chain | Notes |
|---|---|
| Monad | 400 ms blocks; 30M gas limit per tx. Staging uses QuickNode for testnet and mainnet, whose endpoint also answers `debug_traceCall`; a provider without it needs a separate trace RPC (`CHAIN_<SLUG>_TRACE_RPC_URL`; the public `https://testnet-rpc.monad.xyz` answers it on testnet). Contracts deployed on testnet by Metropolis (`Baret-Metropolis/docs/CONTRACTS.md`). |
| Arc | Circle's chain; USDC is the gas token (fees in USDC, affects loss and floor maths). Needs a trace-capable RPC provider (open task). Chain ids to confirm. |
| Base | Mature RPC market with trace support; canonical USDC. |
| GOAT | Lesson from Baret-GOAT: some RPCs reject `debug_traceCall` inside a JSON-RPC batch → batching must be configurable per chain (`features.rpcBatch`). |

Per-chain RPC variables: `docs/operations/environments.md`.

## 3. Wallet side

secp256k1 `m/44'/60'/0'/0/i`; EIP-1193 + EIP-6963 provider; viem for building, signing, sending; EIP-3009 for x402.

## 4. Contracts

`contracts/evm` (Foundry, ported; `contracts/evm/README.md`) — see `docs/architecture/contracts.md`.
