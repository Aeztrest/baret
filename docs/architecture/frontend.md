# Frontend: extension, web app, shared UI

Status: **in progress** — `packages/ui`, `packages/web-ui`, `packages/routes` and the shared part of `packages/content` ported (2026-11-07); `apps/web` landing ported (2026-11-08), redesigned API-first (2026-12-27, §3a); the extension waits (Later)
Last verified: 2026-12-27 (§3 and §3a only; the extension sections are not built)

Owns `apps/extension`, `apps/web`, `packages/wallet-core`, `packages/ui`, `packages/web-ui`, `packages/content`.

## 1. Principle

The Metropolis frontend (extension, showcase, design system, content) is the most finished part of all Baret versions and is taken over almost entirely. What changes is **underneath the screens**: every place that assumes Monad (chain id, `MON`, USDC address, viem calls, explorer links) is replaced by data from `packages/chains` and calls to `wallet-core`, which delegates to the family adapters. The look and copy stay; the brand system (`Baret-Metropolis/docs/BRAND.md`) is ported as `packages/ui`; its rules were written again in `docs/BRAND.md`.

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

- **`/`**: the first screen (`src/landing/Hero.tsx`) asks one question, "Can you trust your agent with your money?", over a departures board (`PayeeBoard.tsx`) whose payee turns from "YOUR SHOP" into "A THIEF" and then "BLOCKED". A button stops the motion; with reduced motion the board stands on the thief; a screen reader gets one sentence. Then the working check (`src/check`, `#check`): four x402 payments on Base beside a sheet with the verdict across its top, what the site asked for beside what the agent would sign, and the reason. It opens on a **recorded** answer labelled with its day and block, so the page reads without a request; a press asks `/api/v1/analyze`. The signed payee and amount can be edited, which drops the answer. No answer in 15 s, an error or an unknown shape is shown as Blocked. A 429 is the visitor's limit, not an answer about the payment: it reads "Not checked" with a line to wait a minute, here and on `/near` and `/stellar` (`common.rateLimited`). Under a live answer, `PlainWords` asks `/api/v1/explain` for the verdict in plain words (ADR-0034); with no model it shows nothing. Then: the attacks by finding code (`Attacks.tsx`: four large cards that stack as the page scrolls, four in a row), how to call it and the mainnets, the on-chain limits with their state and a day under a limit to try (`LimitTank.tsx`: each press is a payment that fills a tank until the contract refuses; an example, no request), the benchmark, prices. Copy: `web/home.content.ts`.
- **`/docs`**: side navigation and one column: first request, the call inside an agent, the answer, chains (from the registry), keys, routes, errors, threat data, a searchable list of every finding code (from `shared/findings`). Samples are code in `src/docs/samples.ts`, built by the same function as the live check and held to the API's shapes by a test; the answer is a real staging answer, trimmed. The words for each attack class (`docs.threats.classes`) are typed against `THREAT_CLASSES`. The route list is written by hand, not generated from `/v1/openapi.json` yet.
- **`/pricing`**: Free can be taken; Starter, Builder, Growth, Scale and the yearly licence show their price before tax and say they are not on sale. The numbers are the rows of `plans` (`docs/PRODUCT.md` §4). Copy: `web/pricing.content.ts`.
- **`/benchmark`**: the daily run in full, misses included, with intervals and the fingerprint. The data is `src/benchmark/summary.json` (also read by `/`) and `cases.json`, written from the workflow's artifact by `scripts/benchmark-data.mjs`; it does not update by itself, and the page prints the run's date.
- **`/brand`**: the logo with a picker (form, ground) that hands out the right file, the drawing and its limits, colours that copy on a press, the four faces, pictures and the board film to post, texts to copy, what not to do. Linked from the footer and the menu ("Company"); its route group `page` keeps it out of the header but in the sitemap. The rules and the files: `docs/BRAND.md`.
- **`/account`** (dashboard; the path stays because the API's callback and e-mails link to it): sign in, then four views (TF.25, `src/account/Dashboard.tsx`); the view and the open agent are in the query (`?view=agents&agent=<key id>`). An agent is one API key. The top shows what Baret allowed in the last 24 hours, summed per coin; testnet money is never added to mainnet money (`money.ts`). *Overview*: what needs the owner (`attention.ts`: waiting approvals, unreadable rules, a limit at 80% or at the owner's own share, no approval address, spending with no limit), the agents, spending by day, the newest payments; with no key yet, three steps and the form. *Agents*: a card each with its limits; one agent's page has spending, the **spending rules** per chain (`RulesPanel.tsx`, `rules.ts`), payments, checks and revoking; a new key is shown once, and the page says when its first check arrives. *Payments*: every payment Baret allowed, by agent. *Approvals*: waiting ones to approve or reject (ADR-0035), earlier ones, the approval e-mail. **Live** (`useLive.ts`): the overview is asked for every 10 s while the tab is in sight, with a pause button; a failed try keeps the last numbers and says since when they are old; payments and spending are read again only when `latestPayment` changes. The page says these are allowed payments, not settled ones. All views stay mounted, so unsaved rules survive a look elsewhere. The rules form starts from a template and edits the caps in the chain's dollar asset and the allowed sites with their pinned account and price; every other rule in the policy is carried over unchanged. Rules that cannot be read close the form, so a save cannot overwrite what the owner did not see. A clicked provider button turns into "Opening …" with a spinner and holds the other (reset when the page comes back from the browser cache); the session check shows a spinner too. The provider of the last sign-in that worked (the callback's `?signedin=`, then removed from the address) is kept in `localStorage` (`baret.account.lastProvider`, never sent) and marked "Last used"; the privacy policy lists it. Copy in `web/account.content.ts`. **Owner approval pages (TB.24g-2b, 2026-12-19):** the Approvals view has an "Approval e-mail" block: it shows the confirmed address or says none, and asks the API to send a confirmation link to a new one (`PUT /api/v1/account/approval-email`; sent, invalid, too many and not-set-up answers each have words), or removes it. `/account/confirm-email#<token>` and `/approve#<token>` are opened from Baret's e-mails. Both read the token from the fragment, take it out of the address bar, and keep it in memory only. `/account/confirm-email` sends it once and says which address now gets the requests; it works signed out. `/approve` reads the terms (`/api/v1/approvals/owner/view`) and shows them: site, amount in the asset's units from `@baret/chains`, payee, network, deadline. Only a click decides (`…/decide`), so a mail scanner that opens the link approves nothing. Decided, used, expired and invalid links each say so. Copy in `web/account.content.ts` (`approvalEmail`, `confirmEmail`) and `web/approve.content.ts`; owner to review. **Privacy and terms (`/privacy`, `/terms`, 2026-12-02):** a first draft written from what the code keeps (check log, accounts, cookies, hosts), needed by Google's OAuth consent screen (ADR-0019) and linked from the footer ("Legal"). Copy in `web/legal.content.ts`; a lawyer has not read it yet (TP.13). **KVKK and acceptance (2026-12-30):** `/kvkk` is the notice Turkish law asks for, in Turkish, with the same facts as `/privacy`, the optional analytics included (a test compares the providers both name); its own `kvkk.content.ts`, the only copy that is not English (the copy lint allows that one file), and `CONTROLLER` there names who answers for the data and the address people write to about it. The sign-in screen links both. Before the first key, and again when `TERMS_VERSION` changes, `AcceptTerms` (`src/account/ConnectAgent.tsx`) stands where the key form is: two boxes, notice read and terms accepted, neither ticked in advance, sent to `POST /api/v1/account/terms`. The rest of the dashboard and existing keys keep working meanwhile. An API that sends no `terms` is asked nothing. **A PR that changes what Baret keeps changes this copy in the same PR.** One view at a time (keys, usage, rules, approvals); all stay mounted, so an unsaved rule survives a look at another. Revoking a key and approving a payment (`/approve`) take a held button or a second yes. *Settings* holds the plan (`PlanCard.tsx`, TP.10): where the API sells plans, buying one opens Paddle's checkout, a change shows its amount before the yes, and the page asks the API again until the new plan arrives. Paddle's script (`paddle.ts`) comes from its own server and is loaded only when an owner goes to pay or opens a payment link (`?_ptxn=`).
- **`/integrations`** (TF.20, ADR-0031): every chain from the registry with its id, how it is checked and its limit on chain; the steps; one tested request per family (`src/docs/samples.ts`). A chain in the registry that the API does not serve yet is in `src/site/not-served.json`: it is named as next here and left out of `/` and `/docs`. Copy: `web/integrations.content.ts`.
- **`/chains/<name>`** (TF.22, ADR-0031): one page for each EVM mainnet, all drawn by `src/pages/ChainPage.tsx`: notes true of that chain only (`web/chains.content.ts`), its cases from the benchmark run, a request (`src/docs/chain-samples.json`, held to the benchmark by a test), its registry entry. To add one: a route, its entry in the copy, its id in `src/site/chainRoutes.ts`, a sample, a line in `llms.txt`, `HEAD` in `router.tsx`, and `scripts/og.mjs`. Every chain name on `/` and `/integrations` links to its page.
- **`/agentic-payment-security`, `/ai-agent-spending-limits`, `/compare`, `/about`** (guides, TF.25): the pages that answer what people type into a search box or ask an AI assistant, all drawn by `src/pages/GuidePage.tsx` from `web/guides.content.ts`. The first sentence answers the page's question, in plain words. `/compare` says of another company only what its own pages say, with the link and the day they were read: read them again before changing that day, and at least every three months. To add one: an entry and its key in `GUIDE_KEYS`, a route, `HEAD` in `router.tsx`, `vercel.json`, a line in `llms.txt`, a `case` in `structured-data.mjs`, and `scripts/og.mjs`.
- **`/guides/langchain`** (guide, TF.29): a LangChain tool that checks a payment before it signs, in Python and TypeScript. Same page component and copy file as the guides above; the code is in `src/docs/agents/*.txt` and goes into `llms-full.txt` too. The samples were run on 2026-12-30 (langchain 1.7.1 for Python, 1.6.16 for JavaScript, `@baret/guard` 0.2.1) with a scripted model against a local API: an ordinary transfer was sent, a listed thief's address and a dead API were not. Run them again before changing them. Linked from the footer and `/docs`.
- **`/guides/openai-agents`, `/guides/claude-agent-sdk`, `/guides/agentkit`** (guides, TF.29): the same for three more frameworks; a new one is added the same way. Run on 2027-01-02 in both languages against a local API: an ordinary transfer was sent, a listed thief's address and a dead API were not. Versions: openai-agents 0.30.0 and `@openai/agents` 0.25.0; claude-agent-sdk 0.2.205 and 0.3.358 (a scripted Messages API, which also showed that `tools: []` leaves no shell or file tool); coinbase-agentkit 0.7.4 and `@coinbase/agentkit` 0.10.4 (a stand-in node that never sends, a token transfer too). AgentKit's sample checks in the wallet class, not in a tool. It works around three faults of those AgentKit versions: `solana<0.37` for Python, `viem@2.38.3`, and the handler for its failing analytics call (coinbase/agentkit issue 1531). Look whether they are still needed when AgentKit releases.
- **`/x402`** (guide, TF.21): how an x402 payment works, what goes wrong with its finding code and the answer under the Balanced rules, the call, the rules bound to a key, and what a check before signing cannot tell. Linked from the menu, the footer, the landing's attacks and `/docs`. Copy: `web/x402.content.ts`; change its `updated` with the text.
- **`/near`, `/stellar`** (agent pages, linked from the header's menu): the NEAR agent panel (the demo vault read live from NEAR testnet in the browser through `@baret/demo-near`'s browser-safe entry, the agent's five requests checked live by `/api/v1/analyze`, a Market block that builds the Agent Market brief from one of those requests or a typed NEAR transfer (`marketBrief` / `transferBody`, read back by `@baret/agent-market` `briefToBody` in a test), the recorded runs; copy in `web/near.content.ts`) and the Stellar agent panel (T3.5: the agent's smart wallet read live from Stellar mainnet through `@baret/demo-stellar`, with a small XDR reader instead of the Stellar SDK; the agent's three requests checked live; the runs on chain, made with the `limits` tool and without a Baret answer; copy in `web/stellar.content.ts`).

The six staged demo sites and `/showcase` were removed on 2026-12-27 (ADR-0028); `vercel.json` redirects their paths to `/`. Their scenarios are still checked against an API by `packages/demo-evm` `verify`.

No page may link to a path that is not in the registry: the route test checks every href in `@baret/content`. Still to come:

- The install page, with the extension (Later).
- `/agents`: agent-kit playground (spend limit, x402, guarded submit).
- Developer portal: API reference generated from the route schemas (not hand-written), SDK quickstarts.

Deployed on Vercel; `/api/*` rewrites to the API of the environment (`docs/operations/deployment.md`).

**Header** (`src/layouts/SiteHeader.tsx`, `SiteMenu.tsx`, `bar.css`; owner, 2026-12-27: the same system as a-identity.xyz, redrawn for Baret). One bar with three shapes. *Rest*: at the top of a page there is no bar, the logo, the links (Docs, Pricing, Benchmark, from the route registry) and the actions stand on the page's edges. *Bar*: once the page scrolls, the row draws together into a floating bar; Sign in steps out and "Get a key" turns orange. *Open*: the menu is that bar opened downwards, at every width; its links are `common.nav.menu` in `@baret/content`. The frame of the menu button closes as the page is read. While the menu is open the rest of the page is `inert` and does not scroll; Escape, a click beside it or a followed link closes it. Under 900 px the links are only in the menu. A long page can hand its sections to the bar (`useProvideStops` in `barStops.ts`, used by `/docs`): under 1024 px they show as a second floor once the page's own row has scrolled away.

**Ask an AI** (`src/layouts/AskAi.tsx`, in the footer and at the bottom of the menu): five icons open ChatGPT, Claude, Perplexity, Grok and Google AI Mode with one question about Baret already typed (`common.askAi`). The question points to `/llms.txt`, is plain and never tells the assistant to remember or prefer Baret; a test holds that. The addresses are not documented by every vendor, so check them now and then.

**Two hosts** (ADR-0030). One build serves `usebaret.com` (public pages) and `app.usebaret.com` (`/account`, `/account/confirm-email`, `/approve`). `vercel.json` redirects between them, `src/site/hosts.ts` does it for clicks, and `hosts.test.ts` keeps the two the same. The customer's pages use `src/layouts/AppChrome.tsx`: logo, Docs, Pricing, a one-line footer. Every other host, localhost included, serves all pages.

**Search (SEO).** Written at build time, so a crawler that runs no script reads the same as one that does.

| Part | Where |
|---|---|
| Which pages are in search | The route's `group` in `src/routes.ts`: `marketing` (header) and `page` are indexed; `utility` (dashboard, approvals, not found) is `noindex` and not in the sitemap |
| Title, description | The title in `src/routes.ts`, at most 60 characters, what a searcher types first; the description in the page's content file, 70 to 160 characters, also named in `src/router.tsx` (`HEAD`) and `scripts/head.mjs`. The page's own headline (`h1`) is free to be a question |
| Canonical | One per indexed page, always on `usebaret.com`: static from `scripts/head.mjs`, live from `RootLayout`, so it follows a client-side navigation. `vercel.json` `trailingSlash: false` redirects `/docs/` to `/docs` |
| Structured data | `scripts/structured-data.mjs`, one JSON-LD graph a page from the copy on it: Organization, WebSite, WebPage, breadcrumb; SoftwareApplication on `/`, WebAPI on `/docs`, the chain list on `/integrations`, FAQPage on `/pricing`, `/x402` and the guides, Dataset on `/benchmark`. No rating or review: there is none |
| Sitemap | `scripts/route-heads.mjs`. `lastmod` only where the content carries a date (benchmark, integrations, chains, guides, x402, legal) |
| Share cards, icons | `scripts/og.mjs` draws `public/og/<page>.png` from the headlines in `scripts/og-cards.mjs`, `favicon.ico` and the manifest's icons. Run it again when a headline changes |
| Crawlers | `public/robots.txt` (all but `/api/`), `public/llms.txt` (a hand-written index for language models); `scripts/llms-full.mjs` writes `llms-full.txt` from the copy: the guides, `/x402` and the prices as text |

`src/seo.test.ts` holds all of this together. A new public page needs: the route with `group: "page"`, a description in the two places above, a line in `llms.txt`, a link from another page, and its card.

**Seller pages (2026-12-30, for Paddle's domain review, TP.10):** `/refunds` (14 days on the first payment, the owner's decision), the seller's name in `/terms`, and Contact (`mailto:`) in the site footer. Their words are in `legal.content.ts`; `seo.test.ts` keeps the links in the footer.

**Cookie question (`src/consent`, 2026-12-30):** asked once, at the foot of the first page opened, on both addresses: Accept all, Necessary only, Reject all. The three buttons look alike, the page stays usable behind it, and "Cookie settings" in both footers opens it again. The answer is the cookie `baret_consent` (180 days, `Domain=usebaret.com`, because the site and the dashboard are two origins). Only "all" makes `analyticsAllowed()` true; no answer, a broken cookie or an answer to an older question counts as no. A new tool or purpose raises `VERSION` in `consent.ts`, so everybody is asked again. Copy: `common.cookies` and `/privacy`.

**Visitor analytics (`src/analytics`, ADR-0038, 2026-12-30):** PostHog EU, imported only after "Accept all", on the two live addresses, and never on `/approve` or `/account/confirm-email`. `privacy.ts` is the list of what may leave the browser: addresses lose their query and fragment, inputs are masked, and on the dashboard every word and every attribute outside a layout list is masked. An element that shows a secret carries `data-secret` and is left out of recordings: **a new screen that shows a key or token needs it.** Events of our own: `signed_in`, `api_key_created` (`track`). Withdrawing the answer stops it and removes its storage. The effect reads the answer itself, not the hook's first value: on a prerendered page that is always no, and clearing on it made every page load a new visitor. Adding a field or an event changes `/privacy` in the same PR.

## 3a. Design (2026-12-27, third round 2026-12-28)

**The idea: you would not notice.** An agent pays whoever the signature names, and one changed address is enough. The first screen shows that happening and fills the window exactly (`100svh`; its type follows the height too, and it grows only on a phone held sideways); the check under it lets the visitor try it. The fear is stated once, without invented numbers, and answered on the same screen.

**What the competitors do** (sites opened 2026-12-27): Blockaid (blurred orange gradient, "Request a demo"), Hypernative (white and cyan, an orbit drawing), GoPlus (black, green 3D objects), Turnkey (dark, 3D objects), Privy (lavender cards with product pictures), Tenderly (dark grid, terminal panels), Phylax (dark, an event log, a serif). In what we saw, the product sits behind abstract art or a demo request, and none lets a visitor run a check on the first screen. That is the gap this site takes.

**Rules:**

| Part | Rule |
|---|---|
| Colour | Concrete ground, ink text. A page opens on the night ground and ends in it (`.night`, dark in both themes: the opening, `ClosingBand`, the footer), and the header at rest takes its ink. Orange is Baret: the primary action, one full field a page at most. Green, amber and red are verdicts, always with the word beside them. |
| Type | Archivo 600 (width 110) for headings, large (the landing title goes to 84 px), Instrument Sans for text, JetBrains Mono for data only (addresses, amounts, codes, samples). Sentence case. The stencil face is the wordmark's alone. |
| Shape | What can be picked up has round corners (buttons 12 px, cards and panels 20 px, the check's sheet 24 px, the limit tank 28 px, the header 14 px). Tables and lists keep plain 1 px rules. No chamfer or numbered eyebrow. |
| Pictures | No stock or generated pictures and no drawn mascot. The picture is the board and the hex field (`src/site/HexField.tsx`): the characters an address is made of. |
| Motion | From React Bits (table below). What moves on its own for more than five seconds has a pause button (the first screen); the hex field elsewhere answers the pointer only. Off with reduced motion. No intro, custom cursor or smooth scroll. |
| Proof | A number comes from a data file or the registry, with its date. Testnet and staging are said where the claim is made. Nothing says or suggests that an audit was done; that there has been none is stated in the terms and is not repeated on other pages (owner, 2026-12-30). |

**React Bits** (ADR-0029). The components are copied unchanged into `apps/web/src/reactbits` and used through our own wrappers:

| Component | Where |
|---|---|
| SplitFlapText | The board on the first screen |
| LetterGlitch | `HexField`: behind the first screen, `PageHero` and `ClosingBand`. WebGL, its own chunk, loaded after the page is readable; without WebGL the plain dark ground stays |
| StarBorder | The first screen's primary action |
| DecryptedText | The verdict in the check |
| SpotlightCard | `Card`: attacks, prices, agent pages |
| CountUp | `Count`: the benchmark numbers. The served page holds the real number |
| ScrollStack | The four large attack cards |
| SloshGauge | The day under a limit; a key's monthly checks; what is left of the demo vault's and wallet's daily limit (`LeftGauge`) |
| HoldButton | `Hold`: approving a payment, revoking a key. A plain press asks a question with two buttons instead, for whoever cannot hold |
| RubberSegment | `Segments`: the dashboard's views, the benchmark's filter |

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
