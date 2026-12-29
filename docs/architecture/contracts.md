# Contracts and deployments

Status: **in progress** — EVM ported (`contracts/evm`: PaymentGuard, PaymentGuardFactory, ReputationRegistry; BaretSafeGuard built, not audited or deployed; own CI job); Stellar `merchant-spend-policy` ported unchanged with its deployments recorded (T3.2, own CI job); Casper not yet; NEAR vault built (ADR-0011)
Last verified: 2026-12-14

## 1. Per family

| Family | Path | Toolchain | Contracts | Model | Source |
|---|---|---|---|---|---|
| EVM | `contracts/evm` | Foundry | `PaymentGuard` (one token, per-merchant per-tx cap, rolling 24 h cap, pause, payment reference), `PaymentGuardFactory`, `ReputationRegistry`; later `ReputationOracleReceiver`, `CompliantPaymentGuard` | Vault owned by the user's account; the agent key can only `pay()` within caps | `Baret-Metropolis/contracts` |
| Stellar | `contracts/stellar` | Soroban SDK 27 (Rust), stellar-cli 26 | `merchant-spend-policy` (ported unchanged, T3.2; deployed on testnet and mainnet, not audited, see `contracts/stellar/README.md`) | **Non-custodial**: a policy signer on the user's passkey-kit smart wallet; funds never leave the wallet; multi-tenant, one deployment for all wallets | `Baret-Stellar/contracts/contracts/merchant-spend-policy` |
| Casper | `contracts/casper` | Odra (Rust) | `PaymentGuard`, `Cep18x402` | Vault + CEP-18 token with `transfer_with_authorization` | `CasperBaret/contracts` |
| NEAR | `contracts/near` | near-sdk 5.30 (Rust), cargo-near | `vault` 0.2.1 (deployed on NEAR testnet, `baret-vault.aeztrest-baret.testnet`; reproducible build, NEP-330) | Vault owned by the user; per asset: limits per transfer and per rolling day and its own receiver list; pause; two-step owner rotation; the agent's function call key reaches only `execute_transfer` and `request_evm_signature` (Chain Signatures); the vault account holds no key, code changes only through the owner's `update_contract` | new (ADR-0011) |

Not ported: Metropolis `SealedStore`, demo contracts (`contracts/src/demo/*` are ported only with the showcase scenarios that use them), Stellar legacy `payment-guard` (superseded).

Open design question (Phase 5+): should EVM move from a custodial vault toward the Stellar model (a scoped session key / ERC-7579 module on a smart account) so every family is non-custodial? Track in `TASKS.md`.

### BaretSafeGuard (EVM, TB.8a; ADR-0027) — built, not audited, not deployed

`contracts/evm/src/BaretSafeGuard.sol`: one deployment for every Safe, each with its own settings (up to two signers, the hash of the one accepted policy, whether `caution` is enough, the delay). It is both the transaction guard and the module guard, and must be both. `setGuard` fails until the Safe has called `setUp`, `setFallbackHandler(0)` and `setModuleGuard`.

| A transaction runs when | How |
|---|---|
| Baret attested it | An EIP-712 signature over the Safe transaction hash, the decision, the policy hash, an expiry and the assertions, at the end of `signatures` (`abi.encode(payload)`, then one word: `BaretAttest/v1` and the length). A module hands its attestation over first, in the same transaction |
| the owners announced it | `announce`, then the delay (1 hour to 7 days), then once, within 7 days. This is also how the guard is removed; nothing of Baret's is needed |
| it only waits or tightens | `announce`, `cancel`, `dropSigner` |

A module the owners exempted (`setModuleExempt`) acts freely.

After an attested transaction the Safe's balances and allowances are held to the assertions (native value that is not listed may not fall at all); owners, threshold, modules, handler and the guard's settings are unchanged unless the attestation says otherwise; the singleton is unchanged; and the Safe is still covered.

- **The policy is pinned** in the contract. Otherwise a stolen key would ask Baret to judge under a policy of its own.
- **No fallback handler.** With Safe's usual one the owners' keys can sign a token permit for the Safe off chain (ERC-1271) and no guard sees it, so a Safe with a handler does not count as covered and its attested transactions revert. The cost: no `safeTransferFrom` of NFTs into it, and no signed messages (x402 included) until TB.8d.
- **No foreign code runs as the Safe.** A `delegatecall` can write a module or an owner that no list shows, or an older nonce, which no check afterwards would find. Only Safe's `MultiSendCallOnly` (fixed at deployment) may be the target of one, and no entry of the batch may call the Safe or the guard: the protection could be off between two entries and back on at the check. So a change of configuration is a transaction of its own. Anything else, a singleton upgrade included, has to be announced.
- **One attested transaction of a Safe per transaction of the chain.** Code inside the first could otherwise use up its promise with a second, or hide a loss behind what the second brings in.
- **Changing Baret's key** is `addSigner` (attested), then `dropSigner`. Calling `setUp` again also works, but ends the exemptions and the announcements.
- **No gas refunds** (`gasPrice` must be 0): a refund is a payment to anyone, in any token.
- **Transient storage (EIP-1153) is needed;** the contract does not deploy on a chain without it. More than 10 modules are refused.
- **No amount below which nothing is asked** (ADR-0027 point 5 allowed one). It could be repeated until the Safe is empty; it needs a rolling cap first.
- **What stays open:** allowances and signed messages from before the install; assets the attestation does not name; whatever Baret judged wrongly. Someone with the owners' keys can cancel the owners' announcements and make their own: watch `Announced`, and rotate the owners with an attested transaction.
- Safe 1.5.0 only: earlier versions have no module guard, so the guard refuses to be installed on them.
- Tested against Safe 1.5.0 compiled from source and against the code at its official addresses. Reviewed twice by a second Claude session (2026-12-29), which found three ways to empty a Safe with one attestation; all are closed and are tests now. That is not an audit.
- Cost, measured in the tests: about 97,000 gas more for an ERC-20 payment.

## 2. Deployment registry

Addresses are data in `packages/chains/deployments/<chain-slug>.json`:

```json
{
  "chain": "eip155:10143",
  "contracts": {
    "PaymentGuardFactory": {
      "address": "0x…", "block": 68468744, "txHash": null,
      "source": "Baret-Metropolis contracts/src/PaymentGuardFactory.sol",
      "sourceVerified": true, "checkedOnChain": "2026-11-07"
    }
  }
}
```

Schema: `deploymentsSchema` in `packages/chains/src/index.ts`. Recorded so far: Monad testnet `PaymentGuardFactory` and `ReputationRegistry` (deployed by Metropolis; code checked on chain 2026-11-07). The source in `contracts/evm` compiles to the same runtime size as the code at both addresses (7,164 and 3,704 bytes), so they are reused, not redeployed.

A testnet file may also carry a `showcase` section: the contracts and wallets the demo scenarios use (ADR-0010, ADR-0028), each with `kind` (`contract` or `account`), `listed` (Baret vouches for it: it joins the chain's known contracts, `knownAddresses()` in `packages/chains`, which the API passes to the engine) and its `role`. Monad testnet has 19 entries (ported from the Metropolis contracts doc, §7, deployed by Metropolis 2026-10-03 and 2026-10-05; every contract's code checked on chain with `eth_getCode` 2026-11-08, the three wallets have no code). Listed: `DemoUsdc` (dUSDC; without it NovaSwap's attack also shows an unknown-contract finding, measured against the live API 2026-11-08), `NovaSwapRouter`, `NightShift`, `OrbitPool`, `OrbitReceipt`, `ClaimHubDistributor`, `ClaimHubToken`, `LaunchSale`, `LaunchToken`. Never listed (a test enforces it for the attack contracts): `NovaSwapDrainer`, `DemoDrainer`, `OrbitPoolSilent`, `LaunchSaleProxy`/`Logic`, `FakeUsdc`, the wallets.

- Written by the deploy script output, reviewed in a PR, never typed by hand into an app.
- Mainnet deployments require: audit report linked here, deployer key from a hardware wallet, owner = multisig.
- Exception, recorded as it is: the Stellar `MerchantSpendPolicy` on mainnet (2026-10-07, legacy repo) is not audited. It has no owner and holds no funds (each wallet's own grants are its only state), and the amounts in its proof run were 0.1 USDC.

## 3. CI

Each family has its own job (path-filtered): EVM `forge fmt --check`, `forge build --sizes`, `forge test` (`.github/workflows/contracts-evm.yml`, built); Stellar `cargo fmt --check`, `clippy -D warnings`, `cargo test`, wasm build, then a clean `stellar contract build --optimize` compared with the deployed code hash (`.github/workflows/contracts-stellar.yml`, built); Casper `cargo odra test` (toolchain pinned in `rust-toolchain`); NEAR `cargo fmt --check`, `cargo test`, `cargo near build` on Rust 1.95 (`.github/workflows/contracts-near.yml`, built).

## 4. Current legacy deployments (reference only, not ours until re-verified)

Kept in the legacy repos' docs: `Baret-Metropolis/docs/CONTRACTS.md` (Monad testnet), `CasperBaret/README.md` (Casper testnet). Phase 1–4 tasks decide per contract whether to reuse a deployment (record it in the registry) or redeploy.
