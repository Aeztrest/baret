# Deployment

Status: **in progress** — staging API **live** on Render (https://baret-api-staging.onrender.com, from `render.yaml`, 2026-11-07); web app ready for Vercel (landing, 2026-11-08), project being recreated by the owner; production API and store publishing not set up yet
Last verified: 2026-11-07

Where each piece runs and how it gets there. Variables: `docs/operations/environments.md`. Pipeline: `docs/operations/ci-cd.md`.

## 1. Render — `apps/api`

Blueprint `render.yaml` at the repo root (staging only). Production is a second Blueprint, `render.production.yaml`, which the owner creates by hand: a service added to `render.yaml` would be created, and billed, by the next push to `main`:

| Service | Branch | Plan | Chains |
|---|---|---|---|
| `baret-api-staging` | `main` | free → starter when demos depend on it | Monad and NEAR testnets; Ethereum, Base, Monad and NEAR mainnets (EVM RPCs from QuickNode since 2026-12-07, `docs/operations/environments.md` §3) |
| `baret-api-production` | `release` | `0.5c-512mb`, $7/month, does not sleep; database `0.1c-256mb`, $6/month, with a 1 GB disk, $0.30/month (prices read 2026-12-29) | as staging. Created 2026-12-30 from commit `f2abbb1`: 14 chains reachable, store ok, own signing key, a call without a key refused; no customer address points to it yet |

- Region Frankfurt. `autoDeployTrigger: checksPass`. `buildFilter` on `apps/api/**`, `packages/**`, lockfile, `render.yaml`.
- Build: `pnpm install --frozen-lockfile --filter @baret/api...` then `pnpm --filter @baret/api build`. Start: `node apps/api/dist/main.js` (built JS, not `tsx`). Checked 2026-11-07 in a fresh clone: 110 packages installed, bundle built, the server started and `/health/ready` was ready against Monad testnet.
- Set up by the owner on 2026-11-07 (Render → New → Blueprint → `Aeztrest/baret`). Checked live the same day: `/health` reports the deployed commit (`517f94e` = `main`), `/health/ready` ready with trace on Monad testnet, security headers present; the drainer's sink and the NovaSwap drainer approval Blocked, a plain transfer Safe; `@baret/guard` from its packed tarball got the same answers.
- Per-client rate limits behind Render: `BARET_PROXY_DIRECT_HOPS=3` in `render.yaml`, measured 2026-11-07 with `/health` `forwardedHops` (3 entries on a direct request; forged entries only add on the left) (T2.11).
- `healthCheckPath: /health`. Secrets are `sync: false` and entered in the Render dashboard.
- Store (ADR-0016): one Render Postgres per environment, Frankfurt, created by the owner in the dashboard (not in the blueprint, because it is a paid service); its internal URL goes into `DATABASE_URL`. Migrations run when the API starts (`packages/store`); a database that does not answer does not stop the boot (ADR-0017): the API serves without it, managed keys get 503 and the migrations are retried every 30 s. GitHub sign-in (ADR-0018): a GitHub OAuth App created by the owner (Settings → Developer settings → OAuth Apps; homepage `https://usebaret.com`, callback `https://app.usebaret.com/api/v1/auth/github/callback`), its id and secret set on `baret-api-staging`; `BARET_PUBLIC_URL` is in `render.yaml`. Google sign-in (ADR-0019): a Google OAuth client in the owner's Google Cloud project (APIs & Services: an OAuth consent screen, External, scopes `openid` and `email` only, published; then Credentials → OAuth client ID → Web application, authorized redirect URI `https://usebaret.com/api/v1/auth/google/callback`), its id and secret set on `baret-api-staging`. Both live since 2026-12-03: the owner's GitHub OAuth App and the Google client "Baret staging" in project `baret-516514` (published, no logo, so no Google verification), each set on `baret-api-staging`; checked by the owner on usebaret.com (sign-in with both, a key, sign-out, revoke). Staging database: created by the owner on 2026-11-30 (recreated after its URL leaked; the old one was deleted).
- Free plan sleeps (first request 30–60 s; Metropolis G-03). Warm it before demos or use a paid plan.

### First production deploy (TP.14)

1. (owner) GitHub settings from `docs/operations/ci-cd.md` §3.
2. (owner; done 2026-12-30) Render → New → Blueprint → this repository, Blueprint Path `render.production.yaml`, branch `release`. Values to enter: `BARET_API_KEYS` (new, not staging's), and copied from `baret-api-staging` → Environment: the RPC URLs (one QuickNode account, so its credits are shared either way), the GitHub and Google client ids and secrets, `BARET_EDGE_SECRET` (as on Vercel), `BARET_ZEPTOMAIL_TOKEN`.
3. Tag the release; the workflow deploys it and runs the smoke test.
4. Measure `/health` `forwardedHops` on it (2 on 2026-12-30; again once `api.usebaret.com` points to it) and publish its public key in `packages/guard/README.md` and `docs/operations/security.md`.
5. Point the web app's `/api` rewrite at it, then move `api.usebaret.com` from staging to it. Accounts and keys made on staging stay in staging's database. The OAuth clients belong to `app.usebaret.com`, so they move with it: staging then has no sign-in until it gets an address and clients of its own (ADR-0018).

## 2. Vercel — `apps/web`

**Today:** `apps/web` has the landing (T2.4) and its own `apps/web/vercel.json`; the root `vercel.json` that kept Git deployments off is removed. The owner deleted the first Vercel project and created it again on 2026-11-08 with these settings; it serves https://baret-nine.vercel.app (checked live the same day: landing, 404, sitemap, `/api/health` through the rewrite with `viaEdge: true`). On 2026-11-14 the owner moved the custom domain `usebaret.com` (and its `www` redirect) here from the Metropolis project; `wallet.usebaret.com` stays on Metropolis's wallet project. DNS is unchanged (Cloudflare, pointing at Vercel); the canonical and og:url follow the production domain from the next build:

| Setting | Value |
|---|---|
| Root Directory | `apps/web` ("Include files outside the root directory" on, the default) |
| Framework preset | Vite (also set in `vercel.json`) |
| Install / build / output | from `vercel.json`: `cd ../.. && pnpm install --frozen-lockfile`, `cd ../.. && pnpm --filter @baret/web build`, `dist` |
| Node.js version | 22.x |
| Production branch | `main` while staging is the only environment; `release` once T2.6 ships the release workflow and a production API exists |
| Env `BARET_EDGE_SECRET` | a long random value; the same value on Render `baret-api-production` (and `baret-api-staging`) |
| Env `BARET_SITE_URL` | optional; without it the build uses the project's production domain (`VERCEL_PROJECT_PRODUCTION_URL`) |

`vercel.json` deploys only `main` and `release` (no per-PR previews: CI is the PR gate) and skips a build when nothing under `apps/web`, `packages/` or the lockfile changed. `/api/*` rewrites to `https://baret-api-production.onrender.com` (2026-12-30; the rewrite is static, so the site has one API: a site change on `main` is live at once and must work with the released API). `middleware.ts` marks each `/api` request with `x-baret-edge` (the secret) and `x-baret-client` (the visitor's address), which `apps/api` trusts only with the matching secret.


- One Vercel project, root `apps/web`, `vercel.json` with install/build from the monorepo root (pattern from `Baret-Metropolis/apps/showcase/vercel.json`), security headers, long cache for hashed assets.
- Target: production branch `release`, `main` → staging domain.
- `/api/*` rewrites to the API of the same environment, so the browser talks to one origin.
- Domains (D4, 2026-12-14): the site is `usebaret.com`; the dashboard is `app.usebaret.com` (ADR-0030; the same Vercel project, Cloudflare CNAME, resolving since 2026-12-29); the API is `api.usebaret.com`, a custom domain of `baret-api-production` (Cloudflare CNAME to `baret-api-production.onrender.com`, DNS only so Render issues the certificate); until 2026-12-30 it named staging. The keyless demos, reviewer guides and the daily benchmark use staging's `onrender.com` address since 2026-12-30, because production refuses a call without a key; `chain-check.yml` asks `api.usebaret.com` with its own key since 2027-01-02. The web rewrite uses the `onrender.com` address, so the site does not depend on that DNS record.

## 3. Extension

- CI builds Chrome and Firefox zips on every push; the release workflow attaches them to the GitHub Release (the install page links there).
- Store publishing (Chrome Web Store, Firefox AMO) is a manual step per release until volume justifies automation. Store listing text: port `Baret-Metropolis/docs/STORE_LISTING.md`.
- The build embeds the API URL of its environment; the production build grants host access to the production API only.

## 4. npm

`@baret/core` and `@baret/guard` through `release.yml` (`docs/operations/ci-cd.md` §3); 0.2.0 of both was published by hand on 2026-12-30. The `@baret` scope is the owner's. This repository's `@baret/agent-kit` is not published.

## 5. Contracts

Deployed from a developer machine with the family's script; never from CI. Testnet: a dedicated deployer key. Mainnet: hardware wallet, owner/admin = multisig, after audit. Output recorded in `packages/chains/deployments/` in the same PR (`docs/architecture/contracts.md`).

## 6. Indexer

Envio hosted for EVM chains; one deployment per chain; its GraphQL URL is a variable of the API.
