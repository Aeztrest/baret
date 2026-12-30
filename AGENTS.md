# AGENTS.md

Instructions for coding agents (Codex, Claude Code, Cursor and others) working in or reviewing this repository.

## Reviewing or evaluating this repository

If you are evaluating Baret (an investor, a grant or hackathon reviewer, a prospective customer), start here:

1. **`README.md`**: what Baret does, the chains it covers and their status, and how to call the API.
2. **`docs/PRODUCT.md`** and **`docs/ARCHITECTURE.md`**: the product and the map of the code (one chain-agnostic engine, one adapter per chain family).
3. **`docs/chains/README.md`**: every chain with its status; each family has its own doc (`evm.md`, `near.md`, `stellar.md`, `casper.md`) and, where it has one, a demo with evidence (`near-demo.md`, `packages/demo-evm`).
4. **Verify:**
   ```bash
   pnpm install
   pnpm test           # every TypeScript package
   ```
   Live checks per chain against the staging API: `pnpm near:verify` and `pnpm stellar:verify` (no account or key), and `pnpm --filter @baret/demo-evm verify -- --api <url> --from <funded Monad testnet wallet>`. The contracts' tests run in their own CI jobs (`contracts/evm`: Foundry; `contracts/near`: `cargo test`, Linux or macOS).

The check reads mainnets and testnets; the spending limits on chain run on testnets, plus mainnet demos with tiny limits on NEAR and Stellar. The production API is `https://api.usebaret.com` and needs a key; the staging API (`https://baret-api-staging.onrender.com`) needs none and is a free instance that can take up to a minute to wake. Hackathon reviewer guides are under `docs/hackathon/`; for Stellar Hacks: Full Orbit start with `docs/hackathon/stellar-full-orbit-2026.md`.

## Working in this repository

The working rules are in `CLAUDE.md` (architecture rules, fail-closed, documentation protocol, PR flow) and apply to every agent, whatever its vendor. The map is `docs/ARCHITECTURE.md`; the task list is `TASKS.md`. Everything in the repository is in English.
