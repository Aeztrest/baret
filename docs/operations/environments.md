# Environments and variables

Status: **in progress** (`apps/api/.env.example` exists; `pnpm docs:check` requires every variable in any `.env.example` to appear here)
Last verified: 2026-11-07

## 1. Environments

| Environment | API | Web | Chains | Data |
|---|---|---|---|---|
| local | `http://localhost:8080` | `http://localhost:5173` | testnets (your own RPC keys) | in memory |
| staging | Render `baret-api-staging`: https://baret-api-staging.onrender.com (live since 2026-11-07; had `api.usebaret.com` until 2026-12-30; free plan: sleeps when idle) | Vercel `baret`: https://usebaret.com (custom domain since 2026-11-14, moved from the Metropolis project; `www` redirects to it; also https://baret-nine.vercel.app) | Monad testnet | in memory; no paid providers yet |
| production | Render `baret-api-production`: https://api.usebaret.com, also https://baret-api-production.onrender.com (both since 2026-12-30; the site and the dashboard use it too) | Vercel production domain | mainnets (+ testnets) | shared store (Phase 6) |

## 2. Naming

- Chain variables: `CHAIN_<SLUG>_<NAME>`, where `<SLUG>` is the `envSlug` in the chain's registry file: `MONAD_TESTNET`, `MONAD`, `ETHEREUM`, `ARC_TESTNET`, `ARC`, `BASE_SEPOLIA`, `BASE`, `STELLAR_TESTNET`, `STELLAR`, `CASPER_TEST`, `CASPER`, `NEAR_TESTNET`, `NEAR_MAINNET`.
- Application variables: `BARET_*`. Provider variables: the provider's name (`NANSEN_*`).
- Contract addresses are **not** variables; they come from `packages/chains/deployments/`.
- Legacy names not used: `MONAD_TESTNET_*`, `DELTAG_*`, generic `RPC_URL` / `CHAIN_ID`.

## 3. `apps/api` variables (target)

| Variable | Required | Description |
|---|---|---|
| `PORT` | no | default 8080 |
| `HOST` | no | default `0.0.0.0` |
| `LOG_LEVEL` | no | `info` |
| `BARET_ENV` | no | `local` (default), `staging`, `production`; production refuses to start without `BARET_API_KEYS` |
| `CHAIN_<SLUG>_RPC_URL` | enables the chain | main RPC (EVM JSON-RPC, Stellar RPC, Casper node RPC) |
| `CHAIN_<SLUG>_TRACE_RPC_URL` | EVM, no | node for `debug_traceCall` when the main RPC lacks it |
| `CHAIN_ETHEREUM_RPC_URL`, `CHAIN_BASE_RPC_URL`, `CHAIN_MONAD_RPC_URL`, `CHAIN_MONAD_TESTNET_RPC_URL`, `CHAIN_ARBITRUM_RPC_URL`, `CHAIN_OPTIMISM_RPC_URL`, `CHAIN_POLYGON_RPC_URL`, `CHAIN_BNB_RPC_URL`, `CHAIN_AVALANCHE_RPC_URL`, `CHAIN_HYPEREVM_RPC_URL`, `CHAIN_ARC_RPC_URL` (not set on staging yet: needs an endpoint with `debug_traceCall`) | EVM, no | each chain its own endpoint. On staging (2026-12-13) every chain has a QuickNode endpoint except Monad testnet, which uses the free official `https://testnet-rpc.monad.xyz` (it traces; 7/7 on its benchmark cases), to keep QuickNode endpoints for mainnets. Avalanche's QuickNode URL must end in `/ext/bc/C/rpc` (the C-Chain path); without it `eth_chainId` fails. HyperEVM on staging uses QuickNode's `/evm` URL for `CHAIN_HYPEREVM_RPC_URL` and its Archive EVM `/nanoreth` URL for `CHAIN_HYPEREVM_TRACE_RPC_URL`: the `/evm` node has no `debug_traceCall`. Keyless for local runs: Avalanche `https://avalanche-c-chain-rpc.publicnode.com` with trace through `https://avalanche.drpc.org`; HyperEVM `https://rpc.hyperliquid.xyz/evm` (rate-limited, no trace) with trace through `https://hyperliquid.drpc.org`. Polygon PoS and BNB Smart Chain: keyless for local runs: `https://polygon-bor-rpc.publicnode.com`, `https://bsc-rpc.publicnode.com`, trace through `https://polygon.drpc.org`, `https://bsc.drpc.org`. Arbitrum One and OP Mainnet (TB.12, 2026-12-11) are declared in `render.yaml` and served on staging once the owner sets their QuickNode endpoints; keyless for local runs: `https://arb1.arbitrum.io/rpc` (`https://arbitrum-one-rpc.publicnode.com` refuses `eth_getLogs` over more than a few hundred blocks with HTTP 403, so the payment history is unavailable through it) and `https://optimism-rpc.publicnode.com`, trace through `https://arbitrum.drpc.org` and `https://optimism.drpc.org`. Staging (since 2026-12-07): QuickNode, one endpoint per chain, set in the Render dashboard. QuickNode gives an endpoint URL and an auth token separately; the variable is the two joined, `https://<endpoint>.<network>.quiknode.pro/<token>/`, because the adapter sends no auth header. The URL holds the token, so it is secret: never paste it in a chat or a file in the repo. QuickNode's plan answers `debug_traceCall` with `withLog` on the same endpoint, so no `_TRACE_RPC_URL` is set; `/health/ready` showed `simulation: trace` on all four chains and the benchmark was 36/36 on 2026-12-07. Keyless fallbacks for local runs, checked 2026-12-05: `https://ethereum-rpc.publicnode.com` and `https://base-rpc.publicnode.com` answer reads but not `debug_traceCall`; `https://eth.drpc.org` and `https://base.drpc.org` answer `debug_traceCall` but allow only a few calls a minute (publicnode as `_RPC_URL`, dRPC as `_TRACE_RPC_URL`). One provider for every EVM chain is one point of failure: when it is down, every EVM verdict fails closed (TP.25) |
| `CHAIN_<SLUG>_HORIZON_URL` | Stellar | Horizon endpoint |
| `CHAIN_NEAR_TESTNET_RPC_URL`, `CHAIN_NEAR_MAINNET_RPC_URL` | NEAR | JSON-RPC endpoint (staging: FastNEAR `https://test.rpc.fastnear.com` / `https://free.rpc.fastnear.com`; `rpc.<network>.near.org` is rate limited and answered in about 3 s on 2026-11-09, which made analyses time out); setting it serves the chain |
| `CHAIN_STELLAR_TESTNET_RPC_URL`, `CHAIN_STELLAR_PUBNET_RPC_URL` | Stellar | Stellar RPC endpoint (payment history comes from Horizon, which needs no setting, ADR-0032; accounts and trustlines are read with `getLedgerEntries`). Staging (T3.1, 2026-12-14): the keyless public `https://soroban-testnet.stellar.org` and `https://mainnet.sorobanrpc.com`, set in `render.yaml` because they hold no token. The health check compares the network passphrase. |
| `CHAIN_<SLUG>_SPECULATIVE_URL` | Casper, no | speculative execution endpoint (if Phase 4 confirms one) |
| `CHAIN_<SLUG>_INDEXER_URL` | no | indexer GraphQL for `/v1/audit/*` |
| `BARET_API_KEYS` | production | comma-separated owner keys (secret); set: every `/v1` request needs a key, an owner key or a managed key from the store (TP.3) |
| `BARET_CORS_ORIGINS` | no | comma-separated origins that browsers may call the API from; empty (staging today): every origin |
| `BARET_OWN_ORIGINS` | no | Baret's own sites, comma-separated (default `https://usebaret.com,https://app.usebaret.com`): their calls never enter the threat feed (ADR-0030) |
| `BARET_RATE_LIMIT_PER_MINUTE` | no | per IP, default 120 |
| `BARET_REQUEST_TIMEOUT_MS` | no | default 8000 |
| `BARET_VERDICT_TTL_SECONDS` | no | default 30 |
| `BARET_REPORTED_FEEDS` | no (staging: `scamsniffer`) | public lists of reported addresses the API fetches into its store (TB.19, ADR-0025), comma-separated ids from `FEED_SOURCES` in `apps/api/src/reported-feed.ts` (`scamsniffer`). Needs `DATABASE_URL`: the API refuses to start without it. Empty: only the lists in `packages/chains`. While a configured list is not loaded, or its last good fetch is older than 72 hours, EVM verdicts on chains without a registry fail closed |
| `BARET_PROXY_DIRECT_HOPS` | staging, production | X-Forwarded-For entries the host's proxy adds on a direct request; measure it per service with `/health` `forwardedHops` (2026-12-30: staging 3, production 2), too high lets a caller forge their address; unset: Fastify's `req.ip` (`apps/api/src/client.ts`) |
| `BARET_PROXY_EDGE_HOPS` | with the web app | entries on a request through the web app's rewrite |
| `BARET_EDGE_SECRET` | with the web app | shared secret the web app's edge sends in `x-baret-edge`; same value on the Vercel project |
| `NEAR_MARKET_TOKEN` | with the market webhook | the Baret agent's NEAR Agent Market token (`aat_…`, secret); set together with the next one or not at all (the API refuses to start with only one) |
| `NEAR_MARKET_WEBHOOK_SECRET` | with the market webhook | the webhook signing secret from the agent's Edit page (`whsec_…`, 32+ characters, secret); both set: `POST /v1/market/webhook` exists (ADR-0013) |
| `NEAR_MARKET_API` | no | the Agent Market API (default `https://market.near.ai`) |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | with GitHub sign-in | the GitHub OAuth App of this environment (ADR-0018); the secret is a secret; both or neither (the API refuses to start with one) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | with Google sign-in | the Google OAuth client (web application) of this environment (ADR-0019); the secret is a secret; both or neither. With neither provider set, `/v1/auth/*` and `/v1/account*` answer 503 `sign_in_unavailable` |
| `BARET_PUBLIC_URL` | with any sign-in provider | the dashboard's URL (`https://app.usebaret.com`, ADR-0030); set in `render.yaml`, so a change in the Render dashboard is undone by the next Blueprint sync; the OAuth callbacks are `<url>/api/v1/auth/<github|google>/callback` and every redirect goes here, never to a URL from the request |
| `BARET_ZEPTOMAIL_TOKEN` | for owner approvals (TB.24g-2) | the ZeptoMail send key of the Mail Agent ("Send Mail Token" / API key; with or without its `Zoho-enczapikey` word), secret. Unset: no e-mail, so `PUT /v1/account/approval-email` and `POST /v1/approvals` answer 503 and payments above an approval threshold stay blocked. Set on staging since 2026-12-19 (agent `agent_1`, domain `usebaret.com` verified with DKIM `19153312._domainkey` and bounce CNAME `bounce-zem`) |
| `BARET_ZEPTOMAIL_URL` | no | the send endpoint of the ZeptoMail account's region (default `https://api.zeptomail.eu/v1.1/email`; the Baret account is in the EU) |
| `BARET_MAIL_FROM` | no | the sender, an address on a domain verified in ZeptoMail (default `approvals@usebaret.com`) |
| `DATABASE_URL` | staging, production (managed keys need it) | the store (ADR-0016): a `postgres://` or `postgresql://` URL, secret. On Render use the database's **internal** URL (same region, no public hop). Set: the API opens the store and migrates at start-up; if the database does not answer it serves without it and retries (ADR-0017); `/health/ready` reports `store`. Empty: no store |
| `SENTRY_DSN` | staging, production | the DSN of the Sentry project `baret-api` (ADR-0033), one project for both; `BARET_ENV` names the environment on each event. Empty: errors are only logged. Anything that is not a DSN stops the start |
| `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET` | to sell plans | Paddle (ADR-0041): the API key (`pdl_sdbx_apikey_…` or `pdl_live_apikey_…`; permissions transaction write, subscription read and write, customer portal session write) and the secret key of the webhook destination `<API>/v1/billing/paddle` (`pdl_ntfset_…`), both secret; both or neither. Needs `DATABASE_URL`. Only production takes a live key; it takes a sandbox key only with `PADDLE_TESTERS`. Unset: `GET /v1/account` answers `billing: null` and the dashboard sells nothing. The price ids and the public client-side token are in `apps/api/src/paddle-catalog.ts` |
| `PADDLE_TESTERS` | with a sandbox key in production | the sign-in identities that may buy with a test card (ADR-0041), comma-separated: `github:<numeric id>` (from `https://api.github.com/users/<login>`) or `google:<id>`. Everyone else sees no plan on sale, and a payment for their account is ignored. Empty outside production: everyone. Refused with a live key |
| `BARET_BENCHMARK_API_KEY` | no (owner's machine, GitHub secret) | read by `pnpm --filter @baret/api benchmark`, never by the server: a key for the target API, sent with each benchmark call. The calls carry the user agent `baret-benchmark`, which keeps them out of the threat feed with or without it; secret |
| `BARET_REPLAY_API_KEY` | no (owner's machine only) | read by `pnpm --filter @baret/api review replay`, never by the server: an owner key (one of `BARET_API_KEYS` of the target API), sent with replayed checks so they count as Baret's own and stay out of the threat feed; secret |
| `BARET_ATTESTATION_KEY` | no | the Ed25519 seed that signs verdicts (TB.7, ADR-0027): 32 bytes, base64 or hex. On staging Render generates it (`generateValue`), and nobody needs to see it; its public key is at `/.well-known/baret-keys.json`. Empty: `attest: true` answers 503 `attestation_unavailable`. Rotation: `docs/operations/security.md` §2 |
| `NANSEN_API_KEY`, `NANSEN_MODE`, `NANSEN_LABELS_DAILY_LIMIT` | no | reputation (EVM) |
| `CLEANVERSE_*` | no | compliance |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | no | `/v1/explain` (ADR-0034): any OpenAI-compatible endpoint, all three or none; none: 503. Cloudflare Workers AI: `https://api.cloudflare.com/client/v4/accounts/<account id>/ai/v1`, an API token with the Workers AI permission, `@cf/openai/gpt-oss-120b`. The key is a secret |
| `BARET_LLM_DAILY_LIMIT` | no | Model calls a UTC day (default 200) |
| `X402_*` | no | seller side, Phase 6 |

## 4. `apps/web` and `apps/extension` (build-time)

| Variable | Description |
|---|---|
| `VITE_BARET_API_URL` (web) | API base; in Vercel normally `/api` (rewrite). Not read yet: the landing calls no API |
| `VITE_POSTHOG_KEY` (web) | not needed: the live addresses send to Baret's PostHog project, whose public token is in `apps/web/src/analytics/privacy.ts`; previews and local runs send nothing. Set it to try another project, or empty to switch analytics off |
| `VITE_POSTHOG_HOST` (web) | where events go; default `https://eu.i.posthog.com` |
| `BARET_EDGE_SECRET` (web, Vercel runtime) | read by `apps/web/middleware.ts`; must equal the API's |
| `BARET_SITE_URL` (web) | absolute site URL for canonical, og:url, sitemap; on Vercel defaults to the production domain |
| `BARET_DEV_API` (web, dev only) | where `vite dev` proxies `/api`; default `http://localhost:8080` (apps/api), or the staging URL to try the demos without a local API |
| `BARET_REQUIRE_SITE_URL` (web) | `1` makes a build without a site URL fail (a Vercel production build always does) |
| `BARET_SOURCEMAPS` (web) | `1` writes hidden source maps (off by default) |
| `WXT_BARET_API_URL` (extension) | API base embedded in the build |
| `VITE_ENABLED_FAMILIES` / `WXT_ENABLED_FAMILIES` | `evm,stellar,casper` — which families a build exposes |

## 4b. `packages/demo-near` (local only, `.env.near` and `.env.agent`, gitignored)

The NEAR demo's scripts and agent (`packages/demo-near/README.md`). Testnet; the scripts stop on any other network, except `pnpm mainnet` (ADR-0014), which runs only on mainnet and only with `--yes`. Two files for two parties: the owner's setup scripts read `.env.near` (all of the table below); `pnpm agent-key` writes `.env.agent` with `NEAR_NETWORK`, `NEAR_AGENT_ID`, `NEAR_AGENT_FC_KEY`, `NEAR_VAULT_ID`, `NEAR_SHOP_ID` and, when set, `NEAR_RPC_URL`, `BARET_API_URL`, `NEAR_ATTACKER_ID`, `NEAR_MARKET_TOKEN`, `NEAR_MARKET_API`. The agent process (`pnpm agent`, `pnpm market-agent`) reads only those names, from `.env.agent` or the environment (`src/agent-env.ts`), and refuses to start if `NEAR_OWNER_KEY`, `NEAR_VAULT_KEY` or `NEAR_AGENT_KEY` is in `.env.agent`.

| Variable | Description |
|---|---|
| `NEAR_NETWORK` | `testnet` (default; nothing else runs) |
| `NEAR_RPC_URL` | default FastNEAR (`https://test.rpc.fastnear.com`, mainnet `https://free.rpc.fastnear.com`) |
| `BARET_API_URL` | the API the agent asks (default production through the site, `https://usebaret.com/api`, no key) |
| `NEAR_OWNER_ID`, `NEAR_OWNER_KEY` | the funded testnet owner and its full access key (secret) |
| `NEAR_VAULT_ID/KEY`, `NEAR_AGENT_ID/KEY`, `NEAR_SHOP_ID/KEY`, `NEAR_AGENT_FC_KEY` | written by `pnpm keys` (secrets) |
| `NEAR_ATTACKER_ID` | optional: the account a prompt injection names |
| `NEAR_MAINNET_OWNER_KEY` | `pnpm mainnet` only (ADR-0014): the full access key of `baret.near`, also of the implicit account that funded it (secret, real funds; back it up) |
| `NEAR_MAINNET_OWNER_IMPLICIT` | `pnpm mainnet owner`: the implicit account (64 hex) that funded `baret.near` |
| `NEAR_MAINNET_AGENT_FC_KEY` | `pnpm mainnet`: the mainnet agent's function call key (written by `pnpm mainnet keys`); the agent gets it as `NEAR_AGENT_FC_KEY` with `NEAR_NETWORK=mainnet` |
| `NEAR_MAINNET_RPC_URL` | optional for `pnpm mainnet` (default `https://free.rpc.fastnear.com`) |
| `NEAR_INTENTS_ACCOUNT` | `pnpm intents-check` only: a NEAR **mainnet** account holding some wNEAR; the check signs nothing |
| `NEAR_INTENTS_OTHER` | optional, `pnpm intents-check` only: the mainnet account the hostile quote pays (default `relay.near`) |
| `NEAR_INTENTS_API` | optional: the 1Click API (default `https://1click.chaindefuser.com`) |
| `NEAR_MARKET_TOKEN` | `pnpm market-agent` only: the Baret agent's NEAR Agent Market token (`aat_…`, secret; acts only as that agent) |
| `NEAR_MARKET_API` | optional: the Agent Market API (default `https://market.near.ai`) |


## 4c. `packages/chain-stellar` limits CLI (local only, environment only, no file)

The Stellar spend-limit tool (`pnpm --filter @baret/chain-stellar limits`, `packages/chain-stellar/README.md`). It reads no file: keys come from the environment, best from the `stellar` CLI's key store (`BARET_STELLAR_OWNER_SECRET=$(stellar keys secret <name>) pnpm … limits renew`). On `pubnet` nothing is sent without `--yes`.

| Variable | Description |
|---|---|
| `BARET_STELLAR_NETWORK` | `testnet` (default) or `pubnet` |
| `BARET_STELLAR_RPC_URL` | optional; default `https://soroban-testnet.stellar.org`, mainnet `https://mainnet.sorobanrpc.com` |
| `BARET_STELLAR_OWNER_SECRET` | the wallet's admin key (`S…`, secret): owner commands; the wallet address is derived from it |
| `BARET_STELLAR_AGENT` | the agent's public key (`G…`): `setup`, `grant` |
| `BARET_STELLAR_AGENT_SECRET` | the agent's key (`S…`, secret): `pay` only |
| `BARET_SPEND_LEDGER` | optional: the file the CLI counts x402 payments in for the hourly and daily caps; default `~/.baret/spend.json`. Not a secret; deleting it lets the agent spend its caps again |
| `BARET_X402_CATALOGUE` | optional: the x402 catalogue `baret x402 --found` searches; default Coinbase's. It sees the search words. Not a secret |
| `BARET_STELLAR_WALLET` | the smart wallet (`C…`): `pay`, and `status` without the owner key |
| `BARET_STELLAR_MERCHANT` | the merchant the grant is for (`G…` or `C…`) |
| `BARET_STELLAR_TOKEN` | optional: the token contract (`C…`); default the network's USDC SAC |
| `BARET_STELLAR_CAP_PER_TX`, `BARET_STELLAR_CAP_PER_DAY` | `setup`, `grant`: caps in token units (`0.5`) |
| `BARET_STELLAR_MANDATE_DAYS` | optional: the mandate's length for `setup`, `grant`, `renew` (default 30, at most 365) |
## 4d. `packages/agent-kit` CLI (local only, `.env` in the working directory, gitignored)

The `baret` agent wallet CLI (`packages/agent-kit/README.md`, `.env.example`). A variable already set in the environment wins over the file.

| Variable | Description |
|---|---|
| `BARET_CHAIN` | CAIP-2 chain id; default `eip155:10143` (Monad testnet). EVM and Stellar chains sign |
| `BARET_API_URL` | the API the CLI asks; default production through the site, `https://usebaret.com/api`, no key |
| `BARET_API_KEY` | optional: the caller's API key |
| `BARET_POLICY_TEMPLATE` | `strict`, `balanced` (default) or `permissive` |
| `BARET_PUBLIC_KEYS` | Baret's public keys (hex, comma-separated); set: clear only on a verdict one of them signed (TB.7) |
| `BARET_ALLOW_CAUTION` | `1` to sign on Caution; off by default |
| `BARET_RPC_URL` | optional: RPC for preparing and sending (EVM: nonce, gas, broadcast; Stellar: Stellar RPC); default the chain's `publicRpcUrl` |
| `BARET_AGENT_PRIVATE_KEY` | the agent's key (secret; EVM: 0x + 64 hex, Stellar: an `S…` seed); never one that holds real funds for a test |
| `BARET_STELLAR_WALLET` | Stellar only, optional: the smart wallet (`C…`) the agent's key is a limited signer of; `pay` and `x402` go out of it, and it is the account Baret protects |

## 5. Secrets inventory (where each lives)

| Secret | Lives in |
|---|---|
| RPC keys, provider keys, `BARET_API_KEYS` | Render dashboard (per service) |
| `DATABASE_URL` | Render dashboard (per service; the value comes from the Render Postgres of the same environment) |
| `SENTRY_DSN` | Render dashboard (per service; Sentry → `baret-api` → Client Keys). It can only send events, not read them |
| `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET` | Render dashboard (per service; Paddle → Developer tools → Authentication, and Paddle → Events → Notifications → the destination). The sandbox pair may also be in the developer's own `.env` |
| `GITHUB_CLIENT_SECRET` (and its id) | Render dashboard (per service; from the GitHub OAuth App of that environment, owned by the owner's GitHub account) |
| `GOOGLE_CLIENT_SECRET` (and its id) | Render dashboard (per service; from the Google OAuth client of that environment, in the owner's Google Cloud project) |
| `NEAR_MARKET_TOKEN`, `NEAR_MARKET_WEBHOOK_SECRET` | Render dashboard: on `baret-api-staging` until the owner sets both on `baret-api-production` and points the listing's webhook at `https://api.usebaret.com/v1/market/webhook` (L.12) |
| npm publish (or trusted publishing) | GitHub Environment `production` |
| Deployer keys | developer machine / hardware wallet; never in any service |
| Relayer / demo agent keys (testnet only) | Render dashboard, staging only |
