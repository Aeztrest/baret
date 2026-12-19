# Frontend: extension, web app, shared UI

Status: **in progress** — `packages/ui`, `packages/web-ui`, `packages/routes` and the shared part of `packages/content` ported (2026-11-07); `apps/web` landing ported (2026-11-08), other pages and the extension next
Last verified: 2026-11-08

Owns `apps/extension`, `apps/web`, `packages/wallet-core`, `packages/ui`, `packages/web-ui`, `packages/content`.

## 1. Principle

The Metropolis frontend (extension, showcase, design system, content) is the most finished part of all Baret versions and is taken over almost entirely. What changes is **underneath the screens**: every place that assumes Monad (chain id, `MON`, USDC address, viem calls, explorer links) is replaced by data from `packages/chains` and calls to `wallet-core`, which delegates to the family adapters. The look and copy stay; the brand system (`Baret-Metropolis/docs/BRAND.md`) is ported as `packages/ui` + a brand section in this doc.

Measured Monad coupling in Metropolis (files mentioning Monad / importing viem): showcase 57 / 34, extension 41 / 6, content 45 / 1, web wallet 18 / 0, wallet-ui 15 / 0, ui 0 / 0. The design system ports as is; the others need a pass.

## 2. `apps/extension` — multichain wallet

Ported from `Baret-Metropolis/apps/extension` (WXT, React, MV3; Chrome + Firefox builds).

### 2.1 Keys and accounts (ADR-0004)

- One BIP-39 seed, encrypted in IndexedDB with the passphrase (existing keystore).
- Accounts derived per family from the same seed:

| Family | Curve | Path (index `i`) | Compatibility target |
|---|---|---|---|
| EVM | secp256k1 | `m/44'/60'/0'/0/i` | MetaMask |
| Stellar | ed25519 (SLIP-10) | `m/44'/148'/i'` | SEP-0005, Freighter |
| Casper | secp256k1 or ed25519 | `m/44'/506'/0'/0/i` | Casper Wallet (to be verified, Phase 4) |

- A family's accounts appear only when that family is enabled in the build (feature flag from `packages/chains`), so EVM can ship before Stellar and Casper are ready.
- Keys live only in the background service worker's memory while unlocked; auto-lock on idle.

### 2.2 Providers injected for dApps

| Family | Provider | Status |
|---|---|---|
| EVM | EIP-1193 `window.ethereum` + EIP-6963 announcement; `wallet_switchEthereumChain` among enabled EVM chains | ported (Metropolis) |
| Stellar | Interface compatible with what Stellar dApps call (SEP-43 / Stellar Wallets Kit module; Freighter-like `signTransaction`, `signAuthEntry`) | research, Phase 3 (legacy: `window.baretStellar` wallet-standard in Baret-Stellar) |
| Casper | Casper Wallet-compatible provider and/or CSPR.click integration | research, Phase 4 (legacy: `window.baret` in CasperBaret) |

### 2.3 Signing flow

Every request (transaction, message, auth entry, x402 payment) goes through one queue → approval window → `wallet-core.check()` → verdict card → Sign / Reject. Blocked needs a deliberate hold to override; an unreachable server is Blocked. The origin is taken from the browser, not from the page.

### 2.4 Screens that change for multichain

Home (balances grouped by chain), account switcher (per family), network selector, Send/Receive (address format per family), Connect (which family the site asked for), Activity (per chain explorer links), Allowances/revoke (EVM first; Stellar/Casper equivalents per adapter), Settings → per-chain policy.

## 3. `apps/web` — public site

Ported from `Baret-Metropolis/apps/showcase` (Vite + React), page by page. **Ported:** the landing, the not-found page, the showcase hub, the NEAR agent panel (`/near`: the demo vault read live from NEAR testnet in the browser through `@baret/demo-near`'s browser-safe entry, the agent's five requests checked live by `/api/v1/analyze`, a Market block that builds the Agent Market brief from one of those requests or a typed NEAR transfer (`@baret/demo-near` `marketBrief` / `transferBody`, read back by `@baret/agent-market` `briefToBody` in a test) so a buyer copies it instead of writing JSON, the recorded runs; copy in `web/near.content.ts`), the Stellar agent panel (`/stellar`, T3.5, 2026-12-16: the agent's smart wallet read live from Stellar mainnet in the browser through `@baret/demo-stellar` — allowance, caps, what is left today, the permission's end, the USDC balance — with a small XDR reader instead of the Stellar SDK, so the page's chunk stays about 24 kB; the agent's three requests checked live by `/api/v1/analyze`; the runs on chain, which were made with the `limits` tool and carry no Baret answer; copy in `web/stellar.content.ts`) and the six demo sites (Monad testnet; checked live with `demo-evm` `verify`, 18 of 18) (`/showcase`: the scenario cards live in `web/hub.content.ts`, one per site with its CAIP-2 chain, ready for the chain filter), with the build pipeline (prerender, per-route heads, sitemap), the Vercel middleware and `vercel.json`. The landing copy (`packages/content/src/web/home.content.ts`) is rewritten for multichain: EVM and NEAR named together as live on testnet, Stellar and Casper as being ported, no provider named, numbers from the code. **Agent first (2026-11-14, owner):** the opener, the hero, the agents block (moved right under the hero, then the Caution block) and the closing speak to someone giving an AI agent money, and lead to the API (`/docs`, `/account`); the wallet half (checks strip, three layers, six demo sites) follows. **No chain leads (ADR-0020, 2026-12-03):** the header nav leads with "API docs", its action is "Get a key" (`/account`); `/near` and `/stellar` are one chain's demo each, out of the header nav (route group `utility`), linked from the footer and the README's chain table; a secondary action opens in place when it is a page of this site and in a new tab only when it is another site. The demo sites' chain code lives in `packages/demo-evm` (ADR-0010: addresses from the registry's `showcase` section, transaction and x402 builders, analyze bodies, the wallet connection); `apps/web` keeps their screens. The demo kit (`apps/web/src/sites/kit`: Baret panel, site frame, wallet picker, sign block) is ported and reads the v2 verdict; its copy is `web/demo.content.ts` and `web/panel.content.ts`. The Metropolis "Baret web wallet" window (a passkey wallet in a popup) is not carried over; the picker lists the browser's wallets, the Baret extension first-class among them. **API docs (`/docs`, T2.4, 2026-12-01):** written new rather than ported, because the API changed (v2 codes, managed keys, plans, ADR-0015). The quickstart posts a NEAR testnet payment to a blocklisted account; its answer is a real staging answer, trimmed. Copy in `web/docs.content.ts`; the samples are code and live in `apps/web/src/docs/samples.ts`, where a test holds them to the verdict's rules and the registered finding codes. A "Threat data" section (2026-12-03, TP.12) gives the words for each attack class (`docs.threats.classes`, typed against `@baret/core` `THREAT_CLASSES`, so a class without words does not compile), how to read an entry and a feed request whose classes and confidence a test checks. **Account (`/account`, TP.9, 2026-12-01):** a developer signs in with GitHub or Google (a button for each provider the API lists at `/v1/auth/providers`) and creates, lists and revokes their own keys; a new key is shown once with a copy button; each live key shows this month's checks. The page is prerendered as its loading state and reads `/api/v1/account` in the browser (`apps/web/src/account/api.ts`, answers parsed with zod); while sign-in is not set up on the API it offers the GitHub issue instead. A clicked provider button turns into "Opening …" with a spinner and holds the other (reset when the page comes back from the browser cache); the session check shows a spinner too. The provider of the last sign-in that worked (the callback's `?signedin=`, then removed from the address) is kept in `localStorage` (`baret.account.lastProvider`, never sent) and marked "Last used"; the privacy policy lists it. Not in the nav: `/docs` leads to it ("Get a key"). Copy in `web/account.content.ts`. **Owner approval pages (TB.24g-2b, 2026-12-19):** `/account` has an "Approval e-mail" block: it shows the confirmed address or says none, and asks the API to send a confirmation link to a new one (`PUT /api/v1/account/approval-email`; sent, invalid, too many and not-set-up answers each have words), or removes it. `/account/confirm-email#<token>` and `/approve#<token>` are opened from Baret's e-mails. Both read the token from the fragment, take it out of the address bar, and keep it in memory only. `/account/confirm-email` sends it once and says which address now gets the requests; it works signed out. `/approve` reads the terms (`/api/v1/approvals/owner/view`) and shows them: site, amount in the asset's units from `@baret/chains`, payee, network, deadline. Only a click decides (`…/decide`), so a mail scanner that opens the link approves nothing. Decided, used, expired and invalid links each say so. Copy in `web/account.content.ts` (`approvalEmail`, `confirmEmail`) and `web/approve.content.ts`; owner to review. **Privacy and terms (`/privacy`, `/terms`, 2026-12-02):** a first draft written from what the code keeps (check log, accounts, cookies, hosts), needed by Google's OAuth consent screen (ADR-0019) and linked from the footer ("Legal"). Copy in `web/legal.content.ts`; it says it is a draft until the privacy review (TP.13). **A PR that changes what Baret keeps changes this copy in the same PR.** Links to pages not yet ported are listed in `PENDING_PATHS` (`apps/web/src/routes.ts`), and the route test accepts no other dead link. Contents when complete:

- Landing + install page (links to the latest extension build).
- **Threat showcase**: one scenario catalogue, filterable by chain. Each scenario = a fake dApp with a safe and a dangerous variant, running against real testnet contracts. Sources: Metropolis (SCRYBE, NOVASWAP, PIXELDROP, ORBITYIELD, CLAIMHUB, LAUNCHPAD on Monad), Baret-Stellar (7 demo dApps), CasperBaret (6 demo dApps). A scenario is shown only for chains whose capabilities can demonstrate it.
- `/agents`: agent-kit playground (spend limit, x402, guarded submit).
- Developer portal: API reference generated from the route schemas (not hand-written), SDK quickstarts.

Deployed on Vercel; `/api/*` rewrites to the API of the environment (`docs/operations/deployment.md`).

## 4. Shared packages

| Package | Role | Change from Metropolis |
|---|---|---|
| `wallet-core` | Keyring, sessions, `check(request)` → verdict, `sign(request, verdict)`, per-account policy store | Rewritten around `WalletAdapter`s; Mera passkey account dropped for now |
| `ui` | Tokens + components (light and dark) | none — **ported**; the network colour becomes per chain (T2.12) |
| `web-ui` | Type, motion, layout, fonts and the check-result blocks (`CheckBlocks`) for the web app | **ported**; `CheckBlocks` reads the new chain-neutral `shared/check` content instead of showcase and wallet page strings; the `/v1/explain` client waits for its route (T2.7) |
| `routes` | Route registry type, `buildHref`, registry and link checks (shared by the web app, the extension options page, a web wallet) | **ported** unchanged |
| `content` | Every word: findings, why a simulation failed (`shared/reasons`: refusal codes in `details.reason`), policy fields, check results, screens, the e-mails the API sends (`shared/email`: the approval address confirmation and the approval request, TB.24g-2) (English; explanations can be asked in `tr`/`zh`) | **shared strings ported**: codes unified (ADR-0006), rules keyed by v2 paths, chain-neutral wording; which codes a rule decides comes from `FINDING_SPECS`, not from content |

## 5. Not taken over (now)

- Metropolis `Baret-Metropolis/apps/wallet` (Mera passkey web wallet) and its `wallet-ui` package: Monad/Mera-specific. Backlog: a passkey wallet per family (Stellar passkey-kit smart wallets are the natural second one).
- Metropolis `metamask-plugin`, `demo` and `routes` packages: re-evaluated when needed.

## 6. Testing

Component tests with Vitest + Testing Library (ported). Browser end-to-end tests (Playwright) for the extension signing flow and the showcase scenarios are a Phase 2 task (Metropolis G-20: none existed).
