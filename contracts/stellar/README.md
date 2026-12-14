# contracts/stellar

Soroban (Rust) workspace. One contract: `merchant-spend-policy`, Baret's spend limit on Stellar. Design and status: `docs/chains/stellar.md` §2; family table: `docs/architecture/contracts.md`.

## MerchantSpendPolicy

A `PolicyInterface` contract for [passkey-kit](https://github.com/stellar/passkey-kit) smart wallets. The wallet owner grants a merchant three limits: a cap per payment, a rolling 24-hour cap and a mandate lifetime. The grant is bound to one Ed25519 sub-key (the agent's).

The sub-key can then pay that merchant within the caps without the owner signing each payment. It can authorise nothing else. Funds never leave the user's own wallet: the contract only decides whether the scoped signer may authorise a given `transfer`.

The contract is multi-tenant: one deployment serves every wallet. It has no owner, no `init()` and holds no balance.

| Function | Auth | Purpose |
|---|---|---|
| `set_allowance(wallet, merchant, signer, cap_per_tx, cap_per_day, mandate_seconds)` | `wallet` | Grant or renew a merchant's caps, bound to the one sub-key that may spend against them. The mandate is at most 365 days. |
| `pause` / `resume` / `revoke(wallet, merchant)` | `wallet` | `revoke` is final until a new `set_allowance`. |
| `install(wallet)` / `uninstall(wallet)` | `wallet` / anyone | Called by the wallet's `add_signer` / `remove_signer` when the policy is registered as its `Policy` signer. |
| `policy__(source, signer, contexts)` | called by the wallet in `__check_auth` | The gate, deny by default: exactly one `transfer` from the wallet, to a merchant with a live, unpaused, unexpired grant for this signer, within both caps. |
| `get_allowance` / `available_today(wallet, merchant)` | view | Read state. |

The `PolicyError` codes appear on chain as `Error(Contract, #n)`:

| # | Name |
|---|---|
| 1 | `NotInstalled` |
| 2 | `StillInstalled` |
| 3 | `NoAllowance` |
| 4 | `NotActive` |
| 5 | `ExceedsPerTx` |
| 6 | `ExceedsDailyCap` |
| 7 | `InvalidAmount` |
| 8 | `MandateExpired` |
| 9 | `NotAllowed` |
| 10 | `WrongSigner` |
| 11 | `Revoked` |
| 12 | `InvalidMandate` |

The 24-hour window is a pruned log. Spends within the same 15-minute slice are merged under the later timestamp, so the log holds at most 97 entries. As a result, an amount can count up to 15 minutes too long, never too short, so the cap is never exceeded.

**Not audited.**

## Source

The source is copied unchanged from `Baret-Stellar/contracts/contracts/merchant-spend-policy` (T3.2, 2026-12-14). That includes comments naming files of the legacy repo (the extension's sub-key code, the x402 defence doc). The bytes are kept as they are so the build gives the deployed code hash.

Changes from the legacy repo:
- this workspace has the one crate (the superseded custodial `payment-guard` is not ported);
- `Cargo.lock` drops that crate and nothing else.

```bash
cd contracts/stellar
cargo test                                                          # the unit tests
stellar contract build --package merchant-spend-policy --optimize   # stellar-cli 26.0.0
```

CI (`.github/workflows/contracts-stellar.yml`) runs fmt, clippy and the tests. A second job rebuilds the wasm the way the deployed one was built and compares its sha256 with the deployed hash `cda12f8a2ac1a8fbe59174b287184fca9298f0b2a4250771f4a35cf5e66e8611`. **They match (first on 2026-12-14): the deployed contracts run this source.**

The deployed wasm records its toolchain in its contract metadata: Rust 1.95.0, soroban-sdk 27.0.6 and stellar-cli 26.0.0. Two things must match to reproduce it:
- that Rust version (1.99.0 gives a different wasm);
- the workspace layout. Cargo hashes a member's path relative to the workspace root into symbol names, so the job builds in the legacy layout (the crate in a `contracts` folder under the workspace root); built from `contracts/stellar` directly, the code differs.

## Deployments

These are recorded in `packages/chains/deployments/stellar-{testnet,pubnet}.json` and were read on chain on 2026-12-14. Both instances run the wasm above.

| Network | Contract | Notes |
|---|---|---|
| testnet | `CCL7DJY2VQAECASTCNG6JLFZRUG4B3BMCMEMNWFOWC47Y5UXIYS7MPNH` | Deployed 2026-10-03. The public RPC reports TTL 0 for it, as it did in the legacy repo. |
| mainnet | `CCFFBHBKOD3NBIUMLTS5LUJ5KSPA6HCVBEO5IRFAGCLZO7HXVMDKDNOS` | Deployed 2026-10-07 ([tx](https://stellar.expert/explorer/public/tx/15ff871d0bac609a5d768d6e6dd376f5c4b52c4ef1cdc8088a72a705dc56e6d1)). The instance and code entries live until ledger 66,895,981: **about 52 days from 2026-12-14, so early February 2027.** |

When a mainnet entry's TTL lapses, the entry is archived. The contract then fails until someone restores it, so extend the TTL before then (`stellar contract extend`, paid by any account; TASKS.md T3.2a).

The mainnet proof run is recorded in the legacy `contracts/contracts/merchant-spend-policy/DEPLOYMENT.md`. In that run, an agent key paid 0.1 USDC from a smart wallet within its caps, and an over-cap payment and a paused merchant were refused. That record stays there.
