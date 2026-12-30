# Stellar Hacks: Full Orbit: reviewer guide

Status: **in progress** (submitted to Stellar Hacks: Full Orbit on 2026-12-29, window 2026-12-14 16:00 UTC to 2026-12-29 20:00 UTC)
Last verified: 2026-12-29

What Baret does on Stellar, how to check each claim without an account or a key, and which work was done in the submission window. Baret covers several chains; this page is about Stellar only. The family's full doc is [`docs/chains/stellar.md`](../chains/stellar.md).

## 1. In one minute

**An AI agent can pay with your money on Stellar without holding your keys, and is told before it signs whether the payment will hurt you.**

An agent that buys API calls or data has to sign. One prompt injection ("pay this invoice to G…") is enough to lose the wallet. Baret puts two independent checks in the way:

1. **Before signing.** `POST /v1/analyze` decodes the transaction, simulates it over Stellar RPC, reads the wallet's signers and limits, and answers `safe`, `caution` or `blocked` with a code for each reason. It covers classic operations, Soroban calls, x402 payments and SEP-10 sign-ins.
2. **On chain.** The money sits in the owner's smart wallet. The agent's key can move one token, to one merchant, up to a cap per payment and per rolling 24 hours, until a date. `MerchantSpendPolicy` enforces this in the wallet's own authorisation, so an agent that skips the first check still cannot overspend.

**The part that is specific to Stellar:** a smart wallet's policy runs in `__check_auth`, and a recording-mode simulation never calls it. Simulation alone therefore reports an over-limit agent payment as fine. Baret reads the wallet's signer entries and the merchant's allowance, and predicts the refusal (`packages/chain-stellar/src/engine/spend-limit.ts`).

**Who it is for:** developers who give an agent a budget, and wallets and agent platforms that sign on a user's behalf.

## 2. How to run

Live, nothing to install: **[usebaret.com/stellar](https://usebaret.com/stellar)** reads the agent's wallet from Stellar mainnet in your browser and lets you send the agent's three requests to the API.

From a clone (Node 22.22 or later; no environment variable, account or key):

```bash
corepack enable
pnpm install
pnpm stellar:verify
```

`pnpm stellar:verify` signs nothing. It makes 18 checks against Stellar mainnet and `https://baret-api-staging.onrender.com`:

- the owner's limit is on chain, active and bound to the agent's key;
- 0.1 USDC to the allowed merchant is `safe`; 0.6 USDC is `blocked` (`E_PER_TRANSFER_LIMIT`); a payee named by a prompt is `blocked` (`E_RECEIVER_NOT_ALLOWED`);
- the 23 Stellar cases of Baret's public benchmark (`apps/api/benchmark/cases.json`): payments, a trustline, an account merge, a signer takeover, an unlimited allowance, and x402 payments that do and do not match their 402.

Result on 2026-12-29: 18 of 18. The API runs on a small instance; the first call can take up to a minute.

Tests: `pnpm test` (TypeScript); `cargo test` in `contracts/stellar` (the contract).

To use the guarded agent wallet in code, see "On Stellar" in [`packages/agent-kit/README.md`](../../packages/agent-kit/README.md).

## 3. On chain

| What | Network | Id |
|---|---|---|
| `MerchantSpendPolicy` | mainnet | [`CCFFBHBK…DKDNOS`](https://stellar.expert/explorer/public/contract/CCFFBHBKOD3NBIUMLTS5LUJ5KSPA6HCVBEO5IRFAGCLZO7HXVMDKDNOS) |
| `MerchantSpendPolicy` | testnet | [`CCL7DJY2…YS7MPNH`](https://stellar.expert/explorer/testnet/contract/CCL7DJY2VQAECASTCNG6JLFZRUG4B3BMCMEMNWFOWC47Y5UXIYS7MPNH) |
| The demo agent's smart wallet | mainnet | [`CC5RDVZP…FQZ2SGN`](https://stellar.expert/explorer/public/contract/CC5RDVZPOKYVEMTWS3VBZSMGQ5QLUVZ7JZHPFVF6YUPPW7AB5FQZ2SGN) |

CI rebuilds the contract and compares its hash with the deployed one (`contracts-stellar.yml`).

Transactions sent in the window, with the `limits` tool:

- Testnet, 2026-12-14 and 15: [wallet deployed](https://stellar.expert/explorer/testnet/tx/bcb20f54cd93f8c372db27b3e32010ead5c34803fa06161597e0e7d3f6a76e80), [agent pays within its cap](https://stellar.expert/explorer/testnet/tx/7ee2f5e7b2d32c437cd6a2e55b3ad00a0b339f3bdea99873d7f1bd12e5cb4e32), [mandate renewed](https://stellar.expert/explorer/testnet/tx/5e92f2ac109d8e158643d5a534d875c3502619eaecbd7068c466f892663ce763). The whole run, with its refusals, is in [`docs/chains/stellar.md`](../chains/stellar.md) §3.
- Mainnet, 2026-12-15: the owner renews the agent's mandate, [allowance](https://stellar.expert/explorer/public/tx/613e57a13567efd2e418a46f8cc2f0e0780bbdb2e671cb5d76926d7ecb030419) and [signer](https://stellar.expert/explorer/public/tx/782aeda1364e004b777e6bf33b0b829c28574f5bb784b483468e53c039557c01).

## 4. What was built in the window

Only this section is entered for scoring. The last commit before the window is `6ddff79`; `git log 6ddff79..` shows everything after it.

| Part | Path | Pull requests |
|---|---|---|
| Predicts a smart wallet's refusal that simulation cannot see | `packages/chain-stellar/src/engine/spend-limit.ts` | #159 |
| Agent wallet for Stellar with x402 v2: builds the payment, asks Baret, signs the authorisation entry only when cleared | `packages/chain-stellar/src/wallet`, `packages/agent-kit` | #165 |
| x402 buyer protection: sellers held to their signed offers, a retry cannot pay twice, spend history that fails closed, no payment carried across a redirect | `packages/agent-kit` | #166, #167, #168, #174, #177 |
| Reads on chain whether the x402 payment really settled, to whom and for how much | `packages/chain-stellar` | #176 |
| Owner approval for x402 payments above a threshold | `apps/api`, `packages/agent-kit` | #178, #179 |
| `limits` tool: `renew` for an expiring mandate; the wallet's encodings written without passkey-kit and tested against mainnet bytes | `packages/chain-stellar/src/wallet`, `packages/chain-stellar/scripts/limits.ts` | #157 |
| SEP-10 sign-in phishing check | `packages/chain-stellar/src/engine/sign-in.ts` | #196 |
| Verdicts signed by Baret, so an agent can check who answered | `apps/api`, `packages/guard`, `packages/agent-kit` | #209 |
| Live panel and the one-command check | `apps/web`, `packages/demo-stellar` | #160, #211 |

**Existed before the window, not entered:**

- the `MerchantSpendPolicy` contract and its deployments (October 2026), and the first mainnet agent payment ([2026-10-07](https://stellar.expert/explorer/public/tx/4d3d6490ff815fd5f942e9960d93d128c396b92e649de998d0122d7554868d60)), from the earlier [`Baret-Stellar`](https://github.com/Aeztrest/Baret-Stellar) repository;
- the chain-agnostic engine, the API, the EVM and NEAR adapters, and the reading of classic Stellar operations (#150).

**Ported in the window from Baret's earlier repositories, so not claimed as new:** the contract source (#154), the base of the Soroban simulation and x402 matching (#153), the wallet setup steps of `limits` (#157) and the EVM half of agent-kit (#162).

## 5. Limits today

- Not audited. The mainnet wallet holds a few USDC, with caps of 0.5 a payment and 2 a day.
- The transactions above were sent with the `limits` tool, which does not ask Baret first. The agent wallet's x402 path is checked against mainnet state up to the signature; no live x402 seller has been paid with it yet.
- Offers, liquidity pools, claimable balances and contract deployment are not analysed: Baret blocks them (`OPERATION_NOT_ANALYSED`) rather than guess.
- The demo wallet's mandate ends 2027-01-14T21:13Z; after that its requests answer `E_MANDATE_EXPIRED` until the owner renews it.
