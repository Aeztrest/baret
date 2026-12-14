# Stellar family

Status: **in progress** — engine side (T3.1) in `packages/chain-stellar`, classic operations only; the spend limit (T3.2), the wallet side and Soroban are still in the legacy `Baret-Stellar` repo, which runs on testnet and has a mainnet `MerchantSpendPolicy` with real agent payments
Last verified: 2026-12-14

Package: `packages/chain-stellar` (`@stellar/stellar-sdk` 17.5.0, the only package that may import it). Chains: `stellar:testnet`, `stellar:pubnet` (registry: `packages/chains/chains/stellar-*.json`).

## 1. Engine side

Request: `{ chain: "stellar:pubnet", request: { kind: "transaction", xdr } }`, the base64 `TransactionEnvelope`, signed or unsigned. The network passphrase comes from `chain`, never from the envelope. A fee bump is unwrapped to the transaction it pays for.

| Step | How (`packages/chain-stellar/src/engine`) |
|---|---|
| read | Stellar RPC only, no Horizon (`rpc.ts`): `getNetwork` (health compares the passphrase), `getLatestLedger` (the pin), `getLedgerEntries` for every account and trustline the transaction touches (balance, reserve from subentries and sponsorships, selling liabilities, signers, thresholds, trustline limit and authorisation). Stellar RPC serves the latest ledger only, so the pin is the ledger read first. A failed read is 503 `rpc_unavailable`. |
| decode | `decode.ts`: `TransactionBuilder.fromXDR` with the chain's passphrase; bytes that are not an envelope are 400. |
| preflight | `pipeline.ts` replays the operations in order against that state and names the result code Stellar would give the first one that fails (`op_no_destination`, `op_underfunded` with the reserve and fee kept, `op_no_trust`, `op_line_full`, `op_has_sub_entries`, `op_already_exists`, `op_low_reserve`, …) as `SIMULATION_FAILED` with `details.reason`. |
| effects | Native and classic-asset deltas of the user's account (the fee included; a merge moves the whole balance; a path payment counts `sendMax` / `sendAmount` out and the minimum in). Assets: `slip44:148` for XLM and `asset:CODE-ISSUER` for classic assets (7 decimals). |
| detectors | `ACCOUNT_MERGE_DETECTED`; `AUTHORITY_CHANGE` for a new signer on the user's account; `MASTER_KEY_REMOVED` when the user's own key can no longer approve a payment (weight 0, or a medium threshold above its weight); `TRUSTLINE_CHANGE_DETECTED`, `UNLIMITED_TRUSTLINE`, `TRUSTLINE_REMOVED` (an asset that is not the chain's USDC is named `CODE:ISSUER`, so a fake USDC shows its issuer); `KNOWN_MALICIOUS_ADDRESS` for a payee or merge target on the reported list. |
| rules | `core.maxLossPercent` per asset (a path payment back to the payer is an exchange: `LOSS_PERCENT_UNAVAILABLE`), `core.minPostBalances` on XLM. |
| not yet | `invokeHostFunction` and the footprint operations (Soroban), offers, liquidity pools, claimable balances, sponsorship, clawback and issuer operations, and `setOptions` flags: each is `OPERATION_NOT_ANALYSED` (fail-closed, blocks under every template). An x402 `payment` context is `X402_SHAPE_INVALID` (Stellar x402 pays through a Soroban auth entry). These come with T3.1a (Soroban) and T3.3. |

Verdicts say `simulation: "preflight"`, `confidence: "medium"`, `pinnedAt: { kind: "ledger" }`. Benchmark: 5 `stellar-*` cases on pubnet (two payments, a trustline, a merge, a signer takeover), 5/5 on 2026-12-14 against a local API on the public RPCs.

Legacy reading, kept for T3.1a: `Baret-Stellar/apps/server/src` (`StellarSimulator` with auth entries stripped for recording-mode preflight, `extractEstimatedChanges`, `parseSorobanAuthTree`, the 8 detector files). The legacy behaviour not carried over: an empty policy `{}` blocked only a few things, and a finding blocked only when its flag was on; here the Stellar adapter uses the same policy templates and registry kinds as every family.

## 2. Spend limit: `MerchantSpendPolicy`

Policy signer for passkey-kit smart wallets: per merchant, a per-tx cap, a rolling 24 h cap and a mandate lifetime, bound to one Ed25519 sub-key; deny by default; multi-tenant. Full description: `Baret-Stellar/contracts/README.md` (ported to `contracts/stellar/README.md`). Testnet contract id in the legacy README: `CCL7DJY2VQAECASTCNG6JLFZRUG4B3BMCMEMNWFOWC47Y5UXIYS7MPNH`; mainnet deployment recorded in the hub repo's technical proof brief. Both are to be re-verified and written to `packages/chains/deployments/` in Phase 3.

## 3. Wallet side

ed25519 SLIP-10 `m/44'/148'/i'`. Classic G-accounts for the person's account; a passkey-kit smart wallet (C-account) for x402 and agent mandates (as in the legacy extension). dApp provider shape: research task (SEP-43 / Stellar Wallets Kit).

## 4. Watch

- The mainnet agent authority used for the investor proof expired on 2026-11-06 (hub README task); renew it before the next demo.
- Legacy names to drop: `@stellar-thorn/*`, `swig-guard`, `DELTAG_*`.
