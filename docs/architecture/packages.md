# Packages, import rules and conventions

Status: **in progress** (built: `packages/core`, `packages/chains`, `packages/chain-evm` engine side, `packages/engine`, `packages/guard`, `packages/ui`, `packages/web-ui`, `packages/routes`, `apps/api`; `apps/web` landing; the rest is the target layout)
Last verified: 2026-11-08

Every app and package, what it may import, and the conventions that apply to all code. `pnpm docs:check` fails if an `apps/*` or `packages/*` directory is missing from the tables below.

## 1. Layout

```
baret/
├── apps/
│   ├── api/            Fastify HTTP API + MCP                         → Render
│   ├── extension/      multichain browser wallet (WXT, MV3)           → GitHub Release / stores
│   └── web/            landing, showcase, /agents, developer portal   → Vercel
├── packages/
│   ├── core/           types + zod schemas, adapter interfaces (no deps but zod)
│   ├── chains/         chain registry + deployments/*.json
│   ├── chain-evm/      EVM adapter            ./engine  ./wallet
│   ├── chain-stellar/  Stellar adapter        ./engine  ./wallet
│   ├── chain-casper/   Casper adapter         ./engine  ./wallet
│   ├── chain-near/     NEAR adapter           ./engine  (ADR-0011)
│   ├── demo-evm/       the web app's EVM demo sites: addresses, builders (ADR-0010)
│   ├── demo-near/      the NEAR demo: testnet setup scripts and the agent (ADR-0011)
│   ├── demo-stellar/   the Stellar agent demo for /stellar: wallet read, request bodies (ADR-0010)
│   ├── agent-market/   Baret on NEAR Agent Market: brief → verdict, market client, webhook check (ADR-0013)
│   ├── engine/         pipeline, universal detectors, policy evaluation
│   ├── providers/      reputation, compliance, prices, LLM clients
│   ├── store/          the API's Postgres: keys, usage, plans, check log (ADR-0016)
│   ├── guard/          @baret/guard — public SDK (published)
│   ├── agent-kit/      @baret/agent-kit — guarded agent wallet + CLI (published)
│   ├── wallet-core/    keyring, sessions, the check-then-sign flow (no UI)
│   ├── content/        every user-facing word, per language
│   ├── ui/             design tokens + React components
│   ├── web-ui/         web-only layer (type, motion, layout, fonts, check-result blocks) for apps/web
│   └── routes/         route registry type, href builder, link checks (no React)
├── contracts/
│   ├── evm/            Foundry
│   ├── stellar/        Soroban (Rust workspace)
│   ├── casper/         Odra (Rust)
│   └── near/           near-sdk (Rust): spend-limit vault (ADR-0011)
├── tooling/            docs-check, secrets-check, import-rules check, hooks
└── docs/
```

## 2. Apps

| App | Purpose | Doc |
|---|---|---|
| `apps/api` | The engine over HTTP (Phase 1 routes **built**); later MCP, x402 seller | `docs/architecture/api.md` |
| `apps/extension` | Multichain wallet with the check before every signature | `docs/architecture/frontend.md` |
| `apps/web` | Public site: landing, per-chain threat showcase, `/agents`, developer portal (**landing built**, other pages being ported) | `docs/architecture/frontend.md` |

## 3. Packages

| Package | npm name | Published | Purpose | Doc |
|---|---|---|---|---|
| `packages/core` | `@baret/core` | yes (dependency of guard) — **built** | Identifiers, units, Effects, findings, GuardPolicy v2 + templates + v1 migration, Verdict, chain config schema, adapter interfaces | `docs/architecture/engine.md` |
| `packages/chains` | `@baret/chains` | no — **built** | Registry of supported chains, features, deployments; `enabledChains(env)`, `policyContext(chain)` | `docs/chains/README.md` |
| `packages/chain-evm` | `@baret/chain-evm` | no — **in progress** | EVM decode/simulate/effects/detectors (`./engine`); signer, prepare/sign/send, x402 message, `PaymentGuard` call (`./wallet`, T2.8); x402 signed offers and receipts, for the payer and the API (`./offer-receipt`) (viem) | `docs/chains/evm.md` |
| `packages/chain-stellar` | `@baret/chain-stellar` | no — **in progress** (engine T3.1, T3.1a; wallet T3.3 in part, T3.5) | Stellar adapter (`@stellar/stellar-sdk` 17.5.0): decode, Stellar RPC reads, preflight replay, effects, detectors (`./engine`); the smart-wallet spend limit and its `limits` CLI, and the agent wallet for `agent-kit` (`./wallet`, `scripts/`) | `docs/chains/stellar.md` |
| `packages/chain-casper` | `@baret/chain-casper` | no | Casper adapter (`casper-js-sdk`) | `docs/chains/casper.md` |
| `packages/chain-near` | `@baret/chain-near` | no — **engine built** (NEAR HACKATHON) | NEAR adapter: decode, preflight, effects, detectors (near-api-js) | `docs/chains/near.md` |
| `packages/demo-evm` | `@baret/demo-evm` | no — **built** | Demo sites' EVM code: addresses from the registry, transaction and x402 builders, analyze bodies (ADR-0010) | `docs/architecture/frontend.md` |
| `packages/demo-near` | `@baret/demo-near` | no — **built** | NEAR demo: vault setup scripts (keys, accounts, deploy, policy, function call key) the agent CLI (NEAR and Chain Signatures scenarios), the NEAR Intents check and the Agent Market poller | `docs/chains/near.md` |
| `packages/demo-stellar` | `@baret/demo-stellar` | no — **built** | Stellar agent demo for `/stellar`: the mainnet agent wallet read over plain fetch (a small XDR reader, no SDK in the browser), the agent's three requests as `/v1/analyze` bodies, prebuilt by `scripts/build.ts` with the SDK | `docs/chains/stellar.md` |
| `packages/agent-market` | `@baret/agent-market` | no — **built** | Baret on NEAR Agent Market: a brief's transaction → one `/v1/analyze` body, the verdict as Markdown, the agent-token market client, webhook signature check, one hire end to end (ADR-0013) | `docs/chains/near.md` §2c |
| `packages/engine` | `@baret/engine` | no — **built** | `createEngine`, `decide`; Metropolis parity tests | `docs/architecture/engine.md` |
| `packages/providers` | `@baret/providers` | no | Optional data sources and LLM client | `docs/architecture/providers.md` |
| `packages/store` | `@baret/store` | no — **built** (connection, migrations, API keys, usage, check log) | Postgres connection (node-postgres), SQL migrations under an advisory lock, a Zod schema per row: API keys, usage, plans, check log (ADR-0016) | `docs/architecture/api.md` §6 |
| `packages/guard` | `@baret/guard` | **yes** — **built** (0.2.0, not yet published) | Client for `/v1/analyze`, verdict helpers; re-exports `@baret/core` | `docs/architecture/sdk.md` |
| `packages/agent-kit` | `@baret/agent-kit` | **yes** (not yet; T2.6) — **built for EVM** (T2.8) **and Stellar** (T3.5) | `AgentWallet`, x402 buyer, `baret` CLI; the family half from `chain-<family>/wallet` | `docs/architecture/sdk.md` |
| `packages/wallet-core` | `@baret/wallet-core` | no | Keyring (seed → accounts per family), sessions, check-then-sign | `docs/architecture/frontend.md` |
| `packages/content` | `@baret/content` | no — **shared strings and the landing built** (other pages come with their apps) | Words for findings, policy rules, common screens | `docs/architecture/frontend.md` |
| `packages/ui` | `@baret/ui` | no — **built** (ported) | Design tokens (Tailwind v4), shadcn-based components, Baret primitives | `docs/architecture/frontend.md` |
| `packages/web-ui` | `@baret/web-ui` | no — **built** (ported) | Web-only signature layer | `docs/architecture/frontend.md` |
| `packages/routes` | `@baret/routes` | no — **built** (ported) | Route registry type, `buildHref`, registry and link checks | `docs/architecture/frontend.md` |

## 3b. Contracts

| Path | Toolchain | Doc |
|---|---|---|
| `contracts/evm` | Foundry | `docs/architecture/contracts.md`, `docs/chains/evm.md` |
| `contracts/stellar` | Soroban (Rust) | `docs/architecture/contracts.md`, `docs/chains/stellar.md` |
| `contracts/casper` | Odra (Rust) | `docs/architecture/contracts.md`, `docs/chains/casper.md` |
| `contracts/near` | near-sdk (Rust) | `docs/architecture/contracts.md`, `docs/chains/near.md` |

## 4. Import rules (enforced in CI by `tooling/import-rules.mjs`, which holds the machine copy of this table: change both together)

A package may import only from the packages in its row (plus external libraries listed).

| Package | May import | External chain libraries |
|---|---|---|
| `core` | — | none (zod only) |
| `chains` | `core` | none |
| `chain-<family>` | `core`, `chains` | its own family's library only (NEAR: `near-api-js`, `@near-js/*`) |
| `providers` | `core` | none |
| `store` | none | none |
| `engine` | `core`, `chains`, `providers`, `chain-*/engine` (through the registry only) | none |
| `guard` | `core` | none |
| `agent-kit` | `core`, `guard`, `chains`, `chain-*/wallet` | via adapters only |
| `wallet-core` | `core`, `guard`, `chains`, `chain-*/wallet` | via adapters only |
| `content` | `core` (codes only) | none |
| `ui` | `content` | none |
| `web-ui` | `content`, `ui` | none |
| `routes` | — | none |
| `demo-evm` | `core`, `chains` | the EVM libraries (viem, wagmi), like a real dApp (ADR-0010) |
| `demo-near` | `core`, `chains`, `content`, `agent-market` (the Agent Market poller) | near-api-js (ADR-0010, ADR-0011) |
| `demo-stellar` | `chains` | `@stellar/stellar-sdk` in `scripts/` and tests only; the browser entry has none (ADR-0010) |
| `agent-market` | `content` (finding words and simulation refusal reasons in the deliverable) | none |
| `apps/api` | `engine`, `providers`, `chains`, `core`, `content`, `agent-market` (the market webhook), `store` (ADR-0016), `chain-*/engine` (composition root: it builds the adapters) | none directly |
| `apps/extension` | `wallet-core`, `guard`, `ui`, `content`, `chains`, `core`, `routes` | none directly |
| `apps/web` | `guard`, `ui`, `web-ui`, `content`, `chains`, `core`, `wallet-core` (demo signing), `routes`, `demo-evm`, `demo-near` (its browser-safe entry: read-only vault view, `/near`), `demo-stellar` (read-only wallet view, `/stellar`) | none directly |

The script also fails on a package or app that has no row, so a new package cannot skip this table, and on a package with a `tsconfig.json` that the root `tsconfig.json` does not reference (otherwise `tsc -b` skips it silently; this happened to `chain-evm` and is how a type error reached `main`). Test files (`*.test.*`, `test/`) may import chain libraries to build fixtures; the `@baret` rule still applies to them. Chain libraries it knows: `viem`, `ethers`, `@wagmi/core` (EVM); `@stellar/stellar-sdk`, `@stellar/stellar-base`, `@stellar/freighter-api` (Stellar); `casper-js-sdk`, CSPR.click (Casper). Add a new chain library to the script when an adapter starts using it. A demo package (ADR-0010, `DEMO_FAMILY` in the script) may use the libraries of the family it demos.

Two more rules (not checked by the script yet):
- `chain-<family>/engine` and `chain-<family>/wallet` are separate entry points. The extension bundles only `./wallet`; the API only `./engine`.
- Shared code never contains `if (family === "evm")`. A difference between families is a method on the adapter interface.

## 5. Conventions

- **TypeScript** strict (`tsconfig.base.json`), ESM, `moduleResolution: bundler` for apps and libraries; Node 22.
- **pnpm workspaces**; internal deps as `workspace:*`. Exact versions for external deps; Renovate/Dependabot groups updates weekly (Phase 0 task).
- **Biome** for lint and format (config ported from Metropolis). **Vitest** for tests; each package has `test` and `typecheck` scripts.
- **Zod at every boundary**: env, HTTP request and response, storage reads, provider answers.
- **Errors**: one envelope `{ error: { code, message, details? } }` from the API; library errors are typed classes; never forward a raw upstream error message to a client.
- **Money**: integers in base units as strings in JSON (`"1000000"`), with the asset's decimals carried alongside. Never floats.
- **Time**: UNIX seconds in protocol fields, ISO-8601 in logs and docs.
- **Tests**: pure logic is unit-tested without network; chain tests (`test:chain`) are separate, opt-in, and need RPC env vars.
- Every package has a `README.md`: purpose, public API, how to test.
