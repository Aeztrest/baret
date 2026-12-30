# Baret

**Payment security for AI agents and wallets. Baret checks a payment before it is signed.**

Your AI agent is about to pay. Baret looks first: who gets the money, how much, and what else the signature would allow. It compares that with your rules and answers with one word: Safe, Caution or Blocked.

New to the subject? Read [agentic payment security in plain words](https://usebaret.com/agentic-payment-security), [what Baret is](https://usebaret.com/about) or [how it compares with other tools](https://usebaret.com/compare).

## Why a spending limit is not enough

Your agent is about to sign a transaction. Its spending policy says: small amount, known shop, fine. But the same transaction also hands over control of the account. Or the "payment" raises the agent's own limit. Or the receiver was created an hour ago, or other agents have already reported it. Or the swap quote it was handed pays out to someone else. A spending policy knows *how much and to whom*; it does not know *what the transaction does* or *who is on the other side*.

Baret is a security and policy layer that runs **before** a wallet, a dApp or an AI agent signs, on several chains. One API call, `POST /v1/analyze`: Baret decodes the transaction, simulates it against the chain's current state, runs its detectors over what it would actually do, applies the owner's policy and answers `safe`, `caution` or `blocked`, with a code for each reason. The agent signs `safe`, asks its human on `caution` and refuses `blocked`. For agents it adds an on-chain spending limit (a vault or a policy contract, depending on the chain), so an agent that is compromised and skips the check still cannot overspend.

**Why now.** Signing what you cannot read already costs real money: $3.41B in crypto was stolen in 2025, $713M of it from individuals across about 158,000 personal-wallet compromises ([Chainalysis, via The Block](https://www.theblock.co/post/382477/crypto-hack-2025-chainalysis)). And software now signs on its own: x402 agent payments passed 100 million transactions on Base within about nine months of launch ([Chainalysis, June 2026, via Cointelegraph](https://cointelegraph.com/news/agentic-payment-activity-surpasses-100m-transactions-on-base)). An agent does not hesitate before it signs, so the check has to happen for it, before the signature, and the limits have to sit where the agent cannot reach them.

**Why Baret.** Baret is not new to this. Its earlier per-chain builds, with the same safe / caution / blocked model, are public: [Monad](https://github.com/HackerFetch/Baret-Metropolis) (API, passkey wallet, browser extension, agent vaults; `@baret/guard` on [npm](https://www.npmjs.com/package/@baret/guard), wired into an outside developer's signing path in [Venue](https://github.com/brutaldevvin/venue/commit/cf3371607ccccca80e099b9718a6a16f7c730803)), [Stellar](https://github.com/Aeztrest/Baret-Stellar) (on **mainnet**, an agent key [paid a merchant](https://stellar.expert/explorer/public/tx/4d3d6490ff815fd5f942e9960d93d128c396b92e649de998d0122d7554868d60) within an on-chain cap without the wallet owner signing) and [Casper](https://github.com/Aeztrest/CasperBaret), plus Solana, GOAT and Midnight. Those builds won second place at a Stellar hackathon and two Stellar Instawards ($10,000 in total), and received ecosystem support from Monad and Casper; an Arc grant is in progress. This repository unifies them into one engine with one adapter per chain family.

> **Staging, not audited.** The staging API reads nine EVM mainnets and Monad testnet, Stellar (mainnet and testnet) and NEAR (mainnet and testnet). The spending limits on chain run on testnets, plus mainnet demos with tiny limits on Stellar and NEAR (ADR-0014). Casper is being ported from the earlier build. Status per chain: [`docs/chains/README.md`](docs/chains/README.md).

## Chains

| Family | Status | Spend limit | Demo and evidence |
|---|---|---|---|
| EVM (Ethereum, Base, Arbitrum One, OP Mainnet, Polygon PoS, BNB Smart Chain, Avalanche C-Chain, HyperEVM, Monad) | on staging (mainnets and Monad testnet) | PaymentGuard (`contracts/evm`), Monad testnet | [`packages/demo-evm`](packages/demo-evm/README.md); [`docs/chains/evm.md`](docs/chains/evm.md) |
| NEAR | on staging (testnet and mainnet); mainnet demo with tiny limits | Baret vault (`contracts/near`) | agent panel at [usebaret.com/near](https://usebaret.com/near); [`docs/chains/near-demo.md`](docs/chains/near-demo.md); [`docs/chains/near.md`](docs/chains/near.md) |
| Stellar | on staging (testnet and mainnet), being ported; mainnet agent wallet with small limits | MerchantSpendPolicy (`contracts/stellar`) | agent panel at [usebaret.com/stellar](https://usebaret.com/stellar); [`packages/demo-stellar`](packages/demo-stellar/README.md); [`docs/chains/stellar.md`](docs/chains/stellar.md) |
| Casper | being ported (earlier build on testnet) | PaymentGuard | [`docs/chains/casper.md`](docs/chains/casper.md) |

## Use the API

API reference, quickstart and keys: [usebaret.com/docs](https://usebaret.com/docs). Sign in at [usebaret.com/account](https://usebaret.com/account) to take a key. The OpenAPI 3.1 document is served at `/v1/openapi.json`. The staging API (`https://baret-api-staging.onrender.com`) is a free instance that can take up to a minute to wake.

## Documentation

| Start here | |
|---|---|
| [`docs/PRODUCT.md`](docs/PRODUCT.md) | What Baret is, for whom, and what it promises |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | The map: layers, packages, flows, deployment |
| [`docs/chains/README.md`](docs/chains/README.md) | Supported chains, their status and one doc per family |
| [`docs/README.md`](docs/README.md) | Every document, and which code it owns |
| [`TASKS.md`](TASKS.md) | Where the project is and what comes next |
| [`CLAUDE.md`](CLAUDE.md) · [`AGENTS.md`](AGENTS.md) | Working rules for contributors and coding agents |
| [`docs/hackathon/`](docs/hackathon/stellar-full-orbit-2026.md) | Hackathon reviewer guides: [Stellar Hacks: Full Orbit](docs/hackathon/stellar-full-orbit-2026.md) (2026-12), [NEAR HACKATHON 2026](docs/hackathon/near-2026.md) (ended, no award) |

## Repository layout

```
apps/        api (Render) · web (Vercel)
packages/    core · chains · engine · chain-evm · chain-near · guard · content · ui · web-ui · routes
             demo-evm · demo-near
contracts/   evm (Foundry) · near (near-sdk)
tooling/     docs, secrets and import checks, session hooks
docs/        architecture, chains, operations, decisions, migration, hackathon
```

## Checks

```bash
pnpm test            # all TypeScript packages
pnpm docs:check      # documentation consistency
pnpm secrets:check   # secret scan
```

These run in CI on every pull request; the contracts have their own CI jobs. Each chain also has a live check against a running API: `pnpm --filter @baret/demo-evm verify -- --api <url> --from <funded Monad testnet wallet>` (the demo scenarios), `pnpm near:verify` (the NEAR demo's claims, no key) and `pnpm stellar:verify` (the Stellar agent wallet and benchmark cases, no key).

## License

MIT, see [`LICENSE`](LICENSE) (ADR-0012). `apps/web/src/reactbits` is third-party code under its own licence (ADR-0029).
