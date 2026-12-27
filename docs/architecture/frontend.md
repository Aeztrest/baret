# Frontend: extension, web app, shared UI

Status: **in progress** — `packages/ui`, `packages/web-ui`, `packages/routes` and the shared part of `packages/content` ported (2026-11-07); `apps/web` landing ported (2026-11-08), redesigned API-first (2026-12-27, §3a); the extension waits (Later)
Last verified: 2026-12-27 (§3 and §3a only; the extension sections are not built)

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

Vite, React and a route registry (`apps/web/src/routes.ts`). Every route is prerendered with its own head and hydrated; `scripts/head.mjs` also writes the structured data and the sitemap. The site sells the API (ADR-0015); no chain leads (ADR-0020). Pages:

- **`/`**: the first screen is a working check (`src/check`): one x402 payment on Base, what the site asked for beside what the agent would sign, and Baret's answer. It opens on a **recorded** answer labelled with its day and block, so the page reads without a request; a press asks `/api/v1/analyze`. The signed payee and amount can be edited, which drops the answer. No answer in 15 s, an error or an unknown shape is shown as Blocked. Then: how to call it, the attacks by finding code, the on-chain limits with their state, the benchmark bars, prices. Copy: `web/home.content.ts`.
- **`/docs`**: side navigation and one column: first request, the call inside an agent, the answer, chains (from the registry), keys, routes, errors, threat data, a searchable list of every finding code (from `shared/findings`). Samples are code in `src/docs/samples.ts`, built by the same function as the live check and held to the API's shapes by a test; the answer is a real staging answer, trimmed. The words for each attack class (`docs.threats.classes`) are typed against `THREAT_CLASSES`. The route list is written by hand, not generated from `/v1/openapi.json` yet.
- **`/pricing`**: Free can be taken; Builder, Growth, Scale and the yearly licence show a price and say they are not on sale (quotas: D13). Copy: `web/pricing.content.ts`.
- **`/benchmark`**: the daily run in full, misses included, with intervals and the fingerprint. The data is `src/benchmark/summary.json` (also read by `/`) and `cases.json`, written from the workflow's artifact by `scripts/benchmark-data.mjs`; it does not update by itself, and the page prints the run's date.
- **`/account`** (dashboard; the path stays because the API's callback and e-mails link to it): sign in, keys, 30 days of checks by day and chain, the **spending rules** bound to a key per chain (`src/account/RulesPanel.tsx`, `rules.ts`), the approval e-mail. The rules form starts from a template and edits the caps in the chain's dollar asset and the allowed sites with their pinned account and price; every other rule in the policy is carried over unchanged. Rules that cannot be read close the form, so a save cannot overwrite what the owner did not see. A clicked provider button turns into "Opening …" with a spinner and holds the other (reset when the page comes back from the browser cache); the session check shows a spinner too. The provider of the last sign-in that worked (the callback's `?signedin=`, then removed from the address) is kept in `localStorage` (`baret.account.lastProvider`, never sent) and marked "Last used"; the privacy policy lists it. Copy in `web/account.content.ts`. **Owner approval pages (TB.24g-2b, 2026-12-19):** `/account` has an "Approval e-mail" block: it shows the confirmed address or says none, and asks the API to send a confirmation link to a new one (`PUT /api/v1/account/approval-email`; sent, invalid, too many and not-set-up answers each have words), or removes it. `/account/confirm-email#<token>` and `/approve#<token>` are opened from Baret's e-mails. Both read the token from the fragment, take it out of the address bar, and keep it in memory only. `/account/confirm-email` sends it once and says which address now gets the requests; it works signed out. `/approve` reads the terms (`/api/v1/approvals/owner/view`) and shows them: site, amount in the asset's units from `@baret/chains`, payee, network, deadline. Only a click decides (`…/decide`), so a mail scanner that opens the link approves nothing. Decided, used, expired and invalid links each say so. Copy in `web/account.content.ts` (`approvalEmail`, `confirmEmail`) and `web/approve.content.ts`; owner to review. **Privacy and terms (`/privacy`, `/terms`, 2026-12-02):** a first draft written from what the code keeps (check log, accounts, cookies, hosts), needed by Google's OAuth consent screen (ADR-0019) and linked from the footer ("Legal"). Copy in `web/legal.content.ts`; it says it is a draft until the privacy review (TP.13). **A PR that changes what Baret keeps changes this copy in the same PR.**
- **`/showcase`** ("Live demos"): the agent demos first, then the six staged sites, two plain lists (`web/hub.content.ts`). The other demos: the NEAR agent panel (`/near`: the demo vault read live from NEAR testnet in the browser through `@baret/demo-near`'s browser-safe entry, the agent's five requests checked live by `/api/v1/analyze`, a Market block that builds the Agent Market brief from one of those requests or a typed NEAR transfer (`@baret/demo-near` `marketBrief` / `transferBody`, read back by `@baret/agent-market` `briefToBody` in a test) so a buyer copies it instead of writing JSON, the recorded runs; copy in `web/near.content.ts`), the Stellar agent panel (`/stellar`, T3.5, 2026-12-16: the agent's smart wallet read live from Stellar mainnet in the browser through `@baret/demo-stellar` — allowance, caps, what is left today, the permission's end, the USDC balance — with a small XDR reader instead of the Stellar SDK, so the page's chunk stays about 24 kB; the agent's three requests checked live by `/api/v1/analyze`; the runs on chain, which were made with the `limits` tool and carry no Baret answer; copy in `web/stellar.content.ts`), and the six demo sites on Monad testnet (checked live with `demo-evm` `verify`). The demo sites' chain code lives in `packages/demo-evm` (ADR-0010: addresses from the registry's `showcase` section, transaction and x402 builders, analyze bodies, the wallet connection); `apps/web` keeps their screens. The demo kit (`apps/web/src/sites/kit`: Baret panel, site frame, wallet picker, sign block) is ported and reads the v2 verdict; its copy is `web/demo.content.ts` and `web/panel.content.ts`. The Metropolis "Baret web wallet" window (a passkey wallet in a popup) is not carried over; the picker lists the browser's wallets, the Baret extension first-class among them.

No page may link to a path that is not in the registry: the route test checks every href in `@baret/content`. Still to come:

- The install page, with the extension (Later).
- **Threat showcase**: one scenario catalogue, filterable by chain. Each scenario = a fake dApp with a safe and a dangerous variant, running against real testnet contracts. Sources: Metropolis (SCRYBE, NOVASWAP, PIXELDROP, ORBITYIELD, CLAIMHUB, LAUNCHPAD on Monad), Baret-Stellar (7 demo dApps), CasperBaret (6 demo dApps). A scenario is shown only for chains whose capabilities can demonstrate it.
- `/agents`: agent-kit playground (spend limit, x402, guarded submit).
- Developer portal: API reference generated from the route schemas (not hand-written), SDK quickstarts.

Deployed on Vercel; `/api/*` rewrites to the API of the environment (`docs/operations/deployment.md`).

**Header** (`src/layouts/SiteHeader.tsx`, `SiteMenu.tsx`, `bar.css`; owner, 2026-12-27: the same system as a-identity.xyz, redrawn for Baret). One bar with three shapes. *Rest*: at the top of a page there is no bar, the logo, the links (Docs, Pricing, Benchmark, Live demos, from the route registry) and the actions stand on the page's edges. *Bar*: once the page scrolls, the row draws together into a floating bar; Sign in steps out and "Get a key" turns orange. *Open*: the menu is that bar opened downwards, at every width; its links are `common.nav.menu` in `@baret/content`. The frame of the menu button closes as the page is read. While the menu is open the rest of the page is `inert` and does not scroll; Escape, a click beside it or a followed link closes it. Under 900 px the links are only in the menu. A long page can hand its sections to the bar (`useProvideStops` in `barStops.ts`, used by `/docs`): under 1024 px they show as a second floor once the page's own row has scrolled away. The bar and what is in it are the one rounded thing on the site.

## 3a. Design (2026-12-27)

**The idea: asked vs signed.** Baret's product is a comparison, so the site shows it running instead of describing it. The biggest colour on the page is a verdict.

**What the competitors do** (sites opened 2026-12-27): Blockaid (blurred orange gradient, "Request a demo"), Hypernative (white and cyan, an orbit drawing), GoPlus (black, green 3D objects), Turnkey (dark, 3D objects), Privy (lavender cards with product pictures), Tenderly (dark grid, terminal panels), Phylax (dark, an event log, a serif). In what we saw, the product sits behind abstract art or a demo request, and none lets a visitor run a check on the first screen. That is the gap this site takes.

**Rules:**

| Part | Rule |
|---|---|
| Colour | Concrete ground, ink text. Orange is the primary action and the closing field only. Green, amber and red are verdicts only, always with the word beside them. Dark theme has the same roles. |
| Type | Archivo 600 (width 110) for headings, Instrument Sans for text, JetBrains Mono for data only (addresses, amounts, codes, samples). Sentence case. The stencil face is the wordmark's alone. |
| Shape | Square corners, 1 px rules, tables and lists before cards. The floating header is the one exception: it lies over the page, so it has rounded corners and a shadow. Elsewhere no shadow, gradient, texture, chamfer or numbered eyebrow. |
| Pictures | None on the site's own pages. The demo sites keep theirs: they imitate products. |
| Motion | State changes only. No intro, custom cursor, smooth scroll or WebGL. |
| Proof | A number comes from a data file or the registry, with its date. Testnet, staging and "not audited" are said where the claim is made. |

Tokens: `packages/ui/src/tokens.css`. Type scale: `packages/web-ui/src/lib/type.ts`. The site's own blocks: `apps/web/src/site/site.css`. Checked on the built site (2026-12-27): every route at 360 px has no sideways scroll and the main pages in both themes pass axe (WCAG 2.2 AA rules).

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

Component tests with Vitest + Testing Library (ported). The landing's check, the rules form's mapping and the API clients have their own tests. Browser end-to-end tests (Playwright, TF.10) for the extension signing flow and the showcase scenarios are a Phase 2 task (Metropolis G-20: none existed).
