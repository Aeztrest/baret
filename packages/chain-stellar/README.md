# @baret/chain-stellar

The Stellar family adapter: the engine side (`./engine`) and the spend limit's client side (`./wallet`). Design and status: `docs/chains/stellar.md`.

## `./engine`

- `request.ts`: the `/v1/analyze` payload, `{ kind: "transaction", xdr }` (a base64 `TransactionEnvelope`, signed or unsigned; a fee bump is unwrapped).
- `decode.ts`: XDR → transaction with the chain's network passphrase.
- `rpc.ts`: Stellar RPC reads (no Horizon): network passphrase, latest ledger, accounts, trustlines and contract instances through `getLedgerEntries`, `simulateTransaction`. A failed read is 503, never a guess.
- `soroban.ts`: a Soroban call, its authorisations and the SEP-41 token events of its simulation (the simulation runs with the authorisations removed).
- `pipeline.ts`: classic operations replayed against that state (would it fail, what it moves), the Soroban call's simulated movements and allowances, the Stellar detectors, the loss and floor rules, the x402 check. Operations it does not read yet are `OPERATION_NOT_ANALYSED`, which blocks.

`apps/api` serves a Stellar chain when `CHAIN_STELLAR_TESTNET_RPC_URL` / `CHAIN_STELLAR_PUBNET_RPC_URL` is set.

## `./wallet`

The agent spend limit (T3.3): a passkey-kit smart wallet holds the funds, `MerchantSpendPolicy` (`contracts/stellar`) enforces the caps, and the agent's own Ed25519 key is a wallet signer limited to one token and gated by the policy.

- `smart-wallet.ts`: the wallet's signer types as the contract encodes them, its address (derived from the admin key), and the `Signatures` value its `__check_auth` reads. It uses the stellar-sdk directly; the `passkey-kit` package pins an older stellar-sdk. `wallet.test.ts` checks every encoding against real mainnet transactions (`src/wallet/fixtures/`).
- `send.ts`: simulate, sign the wallet's authorisations (address-bound credentials), simulate again with them, cap the fee bid, send, wait. A refusal is a `SorobanRefusal` carrying the contract error codes underneath.
- `spend-policy.ts`: `SpendLimitOwner` (deploy the wallet, install the policy, grant, **renew**, pause, resume, revoke, fund) and `payMerchant` for the agent.

The command line is `scripts/limits.ts`:

```sh
pnpm --filter @baret/chain-stellar limits <status|setup|grant|renew|pause|resume|revoke|fund <amount>|pay <amount>> [--yes]
```

Settings come from the environment only (`docs/operations/environments.md` §4c). On mainnet nothing is sent without `--yes`; without it each step is simulated and its fee printed.
