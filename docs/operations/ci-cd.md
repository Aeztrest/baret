# CI/CD

Status: **in progress** (`.github/workflows/ci.yml` runs docs/secrets checks and lint, typecheck, tests; build, contracts and release jobs come with their packages)
Last verified: 2026-11-07

GitHub Actions is the gate: nothing reaches staging or production unless CI is green on that commit.

## 1. Branches and environments

| Branch / ref | Deploys to | How |
|---|---|---|
| PR branches (`feat/…`, `fix/…`, `docs/…`, `chore/…`) | none (CI is the gate; `apps/web/vercel.json` builds only `main` and `release`) | — |
| `main` | **staging**: Render `baret-api-staging` (testnets; live), Vercel (`apps/web`, production branch `main` until T2.6) | Render `autoDeployTrigger: checksPass` (works: the deployed commit is shown by `/health`); Vercel branch domain |
| `release` | **production**: Render `baret-api`, Vercel production domain | only moved by the release workflow |
| tag `vX.Y.Z` | release workflow | see §3 |

`main` and `release` are protected: PR required, CI required, no force-push, linear history. `release` accepts only fast-forwards from the release workflow.

## 2. Workflows

| File | Trigger | Jobs | State |
|---|---|---|---|
| `.github/workflows/ci.yml` | PR, push to `main` | `docs` (docs-check, secrets-check, import rules); `checks` (install, Biome, typecheck, Vitest, `pnpm build`); `build` (all apps, extension zips as artifact) | `docs` and `checks` live; `build` comes with the first app |
| `contracts-evm.yml` | PR/push touching `contracts/evm/**` | `forge fmt --check`, `forge build --sizes`, `forge test` (checkout with submodules: `forge-std` v1.17.0, `safe-smart-account` v1.5.0 for the tests) | live |
| `contracts-stellar.yml` | PR/push touching `contracts/stellar/**` (and on demand) | job `policy`: `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`, wasm build (stable Rust, build cache); job `wasm` (after it, no cache): stellar-cli 26.0.0 `stellar contract build --optimize` on Rust 1.95.0 (the `rsver` the deployed wasm records), in the legacy workspace layout (cargo hashes the member's relative path into symbols), sha256 against the deployed `cda12f8a…6e8611`, fails on a difference (matched since 2026-12-14); artifact `merchant-spend-policy-wasm` | live |
| `contracts-casper.yml` | `contracts/casper/**` | Odra build + tests | Phase 4 |
| `contracts-near.yml` | PR/push touching `contracts/near/**` (and on demand) | job `vault`: `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test` (Rust 1.95, build cache); job `wasm` (after it, a clean checkout with no cache): `cargo near build reproducible-wasm` in the image pinned by digest in `vault/Cargo.toml` (NEP-330), the wasm's NEAR code hash (base58 of sha256) in the job summary, artifact `baret-near-vault-wasm`. Two runs on one commit give the same hash | live |
| `release.yml` | tag `v*` | §3 | Phase 2 |
| `benchmark.yml` | daily (cron `17 5 * * *`) and on demand | TP.23: `pnpm --filter @baret/api benchmark` against the staging API; the run summary lists each verdict that was not correct, the report is kept 90 days as the artifact `benchmark-report` (for `review import`). A wrong verdict does not fail the run. Sends the repository secret `BARET_BENCHMARK_API_KEY` when set | live |
| `keep-warm.yml` | every 10 min (cron `*/10 * * * *`; the job does nothing after 2026-11-30), and on demand | `GET /health` on the staging API, so the free Render instance does not sleep while NEAR HACKATHON judges call it (2026-11-14 → 25); then, when the repository secret `NEAR_MARKET_TOKEN` is set, one pass of the Agent Market poller (`pnpm --filter @baret/demo-near market-agent --once`). Hires are answered by the API's webhook (ADR-0013); this pass is the fallback for a lost delivery. GitHub ran this cron 4 to 8 hours apart on 2026-11-09/10, so nothing time-critical depends on it. Removed when the API leaves Render's free plan | live |
| `reported-refresh.yml` | weekly (cron `23 6 * * 1`) and on demand | TB.2b: `tooling/reported-refresh.mjs`; when an entry changed, force-pushes `chore/reported-refresh` and opens a pull request (needs the repository setting "Allow GitHub Actions to create pull requests", off on 2026-12-27; without it the run summary links the branch). CI does not start by itself on a pull request opened with the workflow token: close and reopen it. Never pushes to `main` | new, not run yet |
| `chain-check.yml` | nightly cron | Live testnet checks: RPCs answer, deployed contracts still exist, one analyse per chain against staging | Phase 2 |

## 3. Release

1. Merge the changesets PR (versions + CHANGELOGs).
2. Tag `vX.Y.Z` on `main`.
3. `release.yml`: checks CI is green for the tagged commit → fast-forwards `release` to it (Render and Vercel production deploy) → publishes `@baret/core`, `@baret/guard`, `@baret/agent-kit` to npm with provenance → creates a GitHub Release with the Chrome and Firefox extension zips.
4. Post-deploy smoke test against production (`/health/ready`, one analyse per enabled chain). Failure → roll back by moving `release` to the previous tag.

## 4. Rules

- Actions pinned to a major version at minimum; third-party actions pinned to a SHA.
- `permissions: contents: read` by default; widen per job.
- Secrets only in GitHub Environments (`staging`, `production`), never in workflow files.
- CI must not need paid API keys; chain tests needing RPC keys run only in `chain-check.yml`.
- Dependabot (`.github/dependabot.yml`) groups npm and Actions updates weekly. It skips major TypeScript upgrades and `dtolnay/rust-toolchain`: Rust stays on 1.95.0 so the Stellar wasm rebuilds to the deployed bytes and near-sdk builds; moving it is a planned change with a new deployed hash.
