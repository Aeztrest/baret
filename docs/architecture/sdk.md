# SDKs: `@baret/guard` and `@baret/agent-kit`

Status: **in progress** — `@baret/guard` 0.2.0 built and packed (not published yet: T2.6, T0.8); `@baret/agent-kit` for EVM (T2.8) and Stellar (T3.5), 2026-12-16; not published
Last verified: 2026-12-16

## 1. `@baret/guard` — for dApps and wallets

- `new TransactionGuard({ baseUrl, apiKey? }).evaluate({ chain, request, policy | policyTemplate, account? })` → `Verdict` (schema-checked).
- No answer, non-2xx, or an answer off the schema → `GuardUnreachableError`; the caller treats it as Blocked.
- Helpers: `isSafe`, `isSignable` (not Blocked), `verdictRefusal(verdict, { chain, now })` (expired or another chain; `now` in Unix seconds).
- Re-exported from `@baret/core`: `createPolicy(name, chainContext)`, `migratePolicyV1(v1, ctx)`, every schema and type.
- **Depends only on `@baret/core`** (types + zod). No chain library: a dApp on any chain can install it.
- **Never signs or submits.**

## 2. `@baret/agent-kit` — for agents

Built for EVM (T2.8) and Stellar (T3.5), 2026-12-16; usage in `packages/agent-kit/README.md`.

- The chain-agnostic half lives in `agent-kit` and never imports a chain library: `AgentWallet({ wallet, baretUrl | guard, rules?, allowCaution?, reviewer? })` with `evaluate(call)`, `guardedSign(call)`, `guardedSubmit(call)`; `payX402(url, { wallet, … })`.
- The family half is a `ChainWallet` from `chain-<family>/wallet`: it builds the family payload of the `/v1/analyze` body and the CAIP-10 account, prepares, signs and sends, and for x402 picks the 402 entry it can pay, builds and signs the scheme's payload. EVM: `evmWallet({ chain, signer, rpcUrl })`, `localSigner(key)`, `paymentGuardPay(...)` (the `PaymentGuard` vault call), in `@baret/chain-evm/wallet`. Stellar: `stellarWallet({ chain, key, rpcUrl, smartWallet? })`, `agentKey(secret)`, and `transfer(...)` for a payment out of the smart wallet, in `@baret/chain-stellar/wallet` (`docs/chains/stellar.md` §3).
- Safe is signed; Blocked → `GuardBlockedError`; unreachable or off-contract → `GuardUnreachableError`; an answer for another chain or expired (`verdictRefusal`) → `VerdictRefusedError`; Caution is refused unless `allowCaution`. The reviewer is a function that can only veto (`ReviewerVetoError`) and is asked only about cleared calls.
- x402 (buyer), the "exact" scheme. The protocol version is `payX402`'s: v1 reads `accepts` from the body and sends `X-PAYMENT` (`{ x402Version: 1, scheme, network, payload }`); v2 reads the `PAYMENT-REQUIRED` header and sends `PAYMENT-SIGNATURE` (`{ x402Version: 2, resource, accepted, payload, extensions? }`, `accepted` being the entry as the server sent it); another version is refused before anything is signed. The family gives the `payload`. EVM: EIP-3009 `TransferWithAuthorization` (`{ signature, authorization }`), the 402 entry matched by CAIP-2 network (or the x402 v1 name of a chain Baret serves, a table in `chain-evm/wallet`); Baret gets the message as `typed-data`. Stellar: a SEP-41 `transfer` out of the smart wallet with the wallet's auth entry signed (`{ transaction }`); Baret gets the transaction with the wallet as the account. Either way with the 402's `requirements` and the caller's `spendHistory`.
- x402 after the check (TB.24, 2026-12-16). A v2 402 whose `resource.url` is on another site is refused before Baret is asked. The signed authorization is valid for what the 402 asks, at most 600 s (`X402_MAX_VALIDITY_SECONDS`; EVM `validBefore`, Stellar the auth entry's expiry ledger). Without `history` the request carries no `spendHistory`, so Baret blocks on caps it cannot count (`X402_SPEND_HISTORY_UNAVAILABLE`) unless the key has Baret's own ledger; an empty list would have read as nothing spent. `beforeSend(spend)` lets a ledger count the payment before it is sent. The result's `spend` counts every payment that was sent unless the seller refused it (402 again, or a receipt with `success: false`): a 5xx after the payment may still have been settled. `receipt` is the seller's `PAYMENT-RESPONSE` (v1 `X-PAYMENT-RESPONSE`), its word only. The CLI keeps a spend ledger per account in `BARET_SPEND_LEDGER` (default `~/.baret/spend.json`, mode 600): counted before sending, taken back if refused, a day kept; a file it cannot read is an error, not an empty history (`src/ledger.ts`).
- x402 `payment-identifier` (TB.24a, 2026-12-16). Every payment has an id (`paymentId`, default `pay_` + 32 hex; 16–128 of `A-Za-z0-9_-`); when the seller's 402 offers the extension, it goes in the payment's `extensions["payment-identifier"].info.id`, the seller's `required` and `schema` kept as sent. Passing the id of an earlier attempt retries that payment: a seller that supports it answers from its cache instead of charging again, and a 409 (the id belongs to another payment) is not counted. The result returns `paymentId`; the CLI prints it, takes `--payment-id` for a retry, and its ledger counts one id once.
- CLI `baret` (`pnpm --filter @baret/agent-kit baret`): `address`, `analyze`, `submit`, `pay`, `x402`, `policy list`; the chain is `BARET_CHAIN` (CAIP-2) and the family's CLI half is a table entry (`src/families.ts`: EVM and Stellar), so a chain of a family with no wallet entry is refused by name. On Stellar a call is `--xdr` and `pay` is `--merchant --amount [--token]` out of `BARET_STELLAR_WALLET`. Exit codes `0` cleared, `1` not cleared (nothing signed), `2` error.
- Not ported yet (T2.8a): the Qwen reviewer and its transcript, the Dynamic server-wallet signer, Permit2 signing; publishing needs `chain-evm/wallet` and `chain-stellar/wallet` published or bundled (T2.6).

## 3. Versioning and publishing

- Changesets. `@baret/core`, `@baret/guard`, `@baret/agent-kit` are published; everything else is private.
- The multichain line starts at **0.2.0** (breaking: `chain` field, policy v2, unified codes). 0.1.x stays documented as Monad-only.
- Published from CI on a release tag only, with npm provenance. Who owns the `@baret` npm scope: to confirm (`TASKS.md`).
- Each published package has a README with a quickstart that is run in CI against the staging API (Phase 2).
- Checked 2026-11-07: `pnpm pack` of `@baret/core` and `@baret/guard` gives tarballs with built `dist/` only and `workspace:*` rewritten to `0.2.0`; installed with npm in an empty project, the README call ran against `apps/api` on Monad testnet with the expected answers.
