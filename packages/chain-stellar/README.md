# @baret/chain-stellar

The Stellar family adapter, engine side (`./engine`). Design and status: `docs/chains/stellar.md`.

- `request.ts`: the `/v1/analyze` payload, `{ kind: "transaction", xdr }` (a base64 `TransactionEnvelope`, signed or unsigned; a fee bump is unwrapped).
- `decode.ts`: XDR → transaction with the chain's network passphrase.
- `rpc.ts`: Stellar RPC reads (no Horizon): network passphrase, latest ledger, accounts and trustlines through `getLedgerEntries`. A failed read is 503, never a guess.
- `pipeline.ts`: classic operations replayed against that state (would it fail, what it moves), the Stellar detectors, the loss and floor rules. Operations it does not read yet are `OPERATION_NOT_ANALYSED`, which blocks.

`apps/api` serves a Stellar chain when `CHAIN_STELLAR_TESTNET_RPC_URL` / `CHAIN_STELLAR_PUBNET_RPC_URL` is set.
