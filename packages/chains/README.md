# @baret/chains

The registry of chains Baret supports and of Baret's own contract deployments. Data, not code: one JSON file per chain in `chains/`, one per chain with contracts in `deployments/`. Every file is validated against `@baret/core` schemas when the module loads.

```ts
import { getChain, getDeployment, enabledChains, policyContext } from "@baret/chains";
import { createPolicy } from "@baret/core";

const monad = getChain("eip155:10143");                       // ChainConfig | null
getDeployment("eip155:10143", "PaymentGuardFactory")?.address;
enabledChains(process.env);                                   // chains whose CHAIN_<SLUG>_RPC_URL is set
createPolicy("balanced", policyContext(monad!));              // template filled for this chain
```

## Adding a chain

Follow `docs/architecture/chain-adapters.md` §4: add `chains/<slug>.json`, import it in `src/index.ts`, add its row to `docs/chains/README.md` (`docs:check` fails without it) and its variables to `docs/operations/environments.md`.

## Adding a deployment

Add the contract to `deployments/<slug>.json` in the same PR as the deploy, with the block, the transaction hash and the date its code was checked on chain. Never type an address into an app.

## Reported addresses

`reported/ofac-sdn.json` (EVM) and `reported/stellar-expert.json` (Stellar) are public lists, rebuilt whole by `node tooling/reported-refresh.mjs`. `reportedAddresses(chain)` merges them with the showcase entries marked `reported`. Import it from `@baret/chains/reported`: the lists are over a megabyte, so the main entry point does not carry them into a page or an SDK.

## Known x402 facilitators

`facilitators/x402-evm.json` names the accounts x402 facilitators settle from, each with its source. Rebuild it with `node tooling/x402-facilitators.mjs`, then `pnpm exec biome check --write packages/chains`. `x402Facilitator(chain, account)` reads it. It only gives a name: being on it is no reason to trust a payment.

Tests: `pnpm --filter @baret/chains test`.

## ERC-7710 delegation framework

`delegation/metamask.json` names the delegation manager and the caveat contracts Baret reads (TB.3g), with the chains where their code was seen. `delegationFramework(chain)` reads it. The engine compares these addresses exactly: an address that is not here is a caveat Baret does not know, which it never counts as a limit.
