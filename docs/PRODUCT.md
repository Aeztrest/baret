# Baret — Product

Status: **planned**
Last verified: 2026-11-07

The single answer to "what are we building, for whom, and why". Architecture is in `docs/ARCHITECTURE.md`. How Baret becomes best in its category, and in which order: `docs/STRATEGY.md`.

## 1. Problem

At the moment of signing, a person or an AI agent cannot see what a transaction will actually do: which contract runs, which allowance it grants, which signer it adds, how much leaves the account. Drainers, look-alike addresses, unlimited approvals, account-takeover operations and blind x402 payments exploit exactly that gap. An agent given a key has no bound on what that key can do. The faster and cheaper chains get, the less any of this can be undone.

The gap exists on every chain, in a different shape on each: EVM approvals and delegatecalls, Stellar signer and trustline operations and Soroban auth entries, Casper session code and associated keys.

## 2. Solution

Baret is one engine that runs **before the signature** on every supported chain:

1. Decodes and simulates the transaction against current chain state.
2. Turns the result into one common model of effects (balance changes, allowances, authority changes, counterparties).
3. Runs risk detectors and reputation/compliance lookups over it.
4. Applies the owner's own policy and returns `safe / caution / blocked` with reasons and the exact balance changes.

For agents, Baret adds an **on-chain spend limit** (per merchant, per transaction, per day) that holds even if the agent or its key is compromised, and checks every x402 payment before it is signed.

## 3. Users and surfaces

Since 2026-11-29 the API comes first (ADR-0015): the rows below are in that order, and the extension waits in `TASKS.md` → Later.

| User | Need | Surface |
|---|---|---|
| dApp / wallet developer | Protect users before they sign | `@baret/guard` SDK + `/v1/analyze` API |
| Agent developer | Let an agent transact and pay without unlimited authority | `@baret/agent-kit` (guarded signer, x402, CLI) + on-chain spend limit + MCP tools |
| Wallet / infrastructure provider | Ship a security layer to their users | API plans, enterprise integration |
| Exchange, PSP, compliance team | Know which addresses and contracts are dangerous | Reputation lookups (`/v1/reputation`, from the check log: built on staging, TP.8; live chain signals TP.8a) and a threat feed (planned, TP.12) |
| Person with a wallet | "What happens if I sign this?" | `apps/extension` — multichain wallet with the check before every signature (Later, ADR-0015) |

## 4. Business model

Revised 2026-11-07. Numbers are base-case targets from the investor model, not facts. Source of truth for the numbers: the hub repo (`../investor-source/model.py`, summary in `../README.md`); if they change there, update this section.

**Principle: businesses pay; people get protection free.** In wallet security the end user does not pay; wallets and platforms do, and they buy a licence. The on-chain spend limits (and the extension, once it returns) are free: they are the showcase and the distribution. Threat data comes from the check log (ADR-0016).

| Line | Buyer | Price | Role |
|---|---|---|---|
| Wallet & platform licence | Wallets, exchanges, custodians, agent platforms, stablecoin issuers, PSPs | $25k–150k/year flat (fair-use checks, SLA, custom rules/detectors, identity checks, reporting) | **Main revenue.** A wallet runs millions of checks; per-check pricing does not fit it |
| API subscription | Small wallets, dApps, agent developers | Free · Starter $19 · Builder $49 · Growth $199 · Scale $799 a month; the numbers are below | Steady income and the funnel toward licences |
| Ecosystem grants | Chain foundations (Stellar, Casper, Monad, Arc) | per programme | **Not revenue**: non-dilutive cash that funds each chain integration |

Lines added 2026-11-29 (ADR-0015). Prices are guesses, not checked against the market, and are not in the investor model:

| Line | Buyer | Price (guess) | Needs |
|---|---|---|---|
| Managed spend limits | Agent platforms | per managed agent per month, or inside the licence | vault / PaymentGuard audit (T6.1), managed setup |
| Reputation lookup | PSPs, marketplaces, agents | per lookup, x402 possible | TP.8 |
| Threat feed (a main line since 2026-12-30: attack types seen, and the addresses behind them) | Exchanges, wallets, compliance teams, analytics platforms | yearly subscription, price not set | built (TP.12: `/v1/threats`, `/v1/threats/stats`, JSON/NDJSON/CSV); needs enough traffic and the privacy review (TP.13) |
| Threat reports | Foundations, investors, press | paid deep report, free summary | the threat feed's data |
| Custom detectors, integration help, incident analysis | Licence customers | per project / per case | the owner's time |

**Decided 2026-12-30 (owner):** income is the API subscription and the threat feed. Pay per check over x402 is dropped (it was $0.005 a verdict; TP.11, D7). Billing is Paddle (D12). The investor model still has the agent-check line and the old plan prices ($99, $499, $1,500+); its totals below are out of date until the model is changed.

### What a check costs, and the plans (D13)

Counted on 2026-12-30: the benchmark's cases through a local API, a proxy counting its JSON-RPC calls to public nodes. Base 20 calls a check (26 cases), Ethereum 18 (14), Monad 31 (12). The public nodes refused some calls (every `debug_traceCall` on Base and Ethereum, 60 `eth_getLogs` on Monad), so the true counts differ somewhat. Stellar and NEAR were not counted.

- QuickNode takes 20 credits an EVM call and twice that for a trace (its credits page, 2026-12-30): about 400 credits a check on Base, 650 on Monad. Beyond the plan's credits a million costs $0.62 on Build (its pricing page as quoted by a search, not opened). So **$0.00025 to $0.0004 a check; the plans use $0.0004**.
- Paddle takes 5% and $0.50 a payment (its pricing page, 2026-12-30).
- Prices are before tax (owner, 2026-12-30): Paddle adds the buyer's sales tax or VAT and pays it to the state. Its fee is taken from the total with tax, so a taxed sale leaves a little less than the table says: in the sandbox a Builder sale in Turkey was $49.00 + $9.80 tax, the fee $3.44 and not $2.95.
- Fixed: QuickNode Build $49 (its 80M credits cover about 120,000 checks) and production on Render $13.30, about $62 a month.

| Plan | Price a month | Checks a month | A minute | Cost if all are used | Paddle | Left |
|---|---|---|---|---|---|---|
| Free | $0 | 10,000 | 60 | $4 | none | -$4 |
| Starter | $19 | 20,000 | 60 | $8 | $1.45 | $9.55 (50%) |
| Builder | $49 | 60,000 | 120 | $24 | $2.95 | $22.05 (45%) |
| Growth | $199 | 250,000 | 300 | $100 | $10.45 | $88.55 (44%) |
| Scale | $799 | 1,000,000 | 600 | $400 | $40.45 | $358.55 (45%) |

Three Builder customers who use everything pay the fixed cost. Past the limit the API answers 429; there is no overage bill, so nobody gets a surprise. The limits count per account, not per key (TP.7b). To do before a plan is sold: QuickNode's own rate has to follow the customers: Build allows 50 calls a second, about 2 checks a second for everyone together, so the first Growth customer needs Accelerate ($249, 125 a second).

**Data rule:** what is sold is derived from checks (flagged addresses and contracts, codes, evidence). A customer's raw requests are never sold.

Not done on purpose: fees on users' transactions or swaps (conflicts with a neutral security layer); a percentage of agent payment volume.

Base case (24 months from the round, M1 = Jan 2027): free pilots M7–9 with one wallet and one agent platform; first paid licence M10; seven $40k licences by M24; agent checks from M7. ARR M12 $87k · M18 $337k · M24 $607k; monthly break-even M19; M18 revenue mix 47% licences / 42% developer plans / 10% agent checks. Grants assumed: $170k, excluded from ARR.

**What this asks of the product:**
- Usage metering and API keys early (before the first pilot, not at mainnet), so a pilot shows who used what. → `TASKS.md` T2.10.
- Licence features: per-customer rules and detectors, SLA-grade monitoring, usage reports. → Phase 6.

Investor-facing milestones: Q1 2027 one repo / one core; Q2 2027 audited EVM mainnet (Monad, Arc, Base) + Stellar in the core + paid checks; H2 2027 pilots and first paid licence; H1 2028 four licences and the seed round.

## 5. Scope

**First target (this codebase, phases in `TASKS.md`):**
- Engine + API serving EVM (Monad first), Stellar and Casper.
- API as a product: managed keys, usage, plan limits, self-serve keys, billing (`TASKS.md` → Phase P).
- Web app: landing with a live check, docs, pricing, benchmark, dashboard, agent pages (the staged demo sites were removed, ADR-0028).
- `@baret/guard` and `@baret/agent-kit` on npm, multichain.
- On-chain spend limit on each family.
- x402: policy check on the buyer side; Baret's own API sold over x402.

**Not now (backlog, see `TASKS.md` → Later):** the multichain extension wallet (ADR-0015), standalone passkey web wallet, MetaMask Agent Wallet plugin, Qwen agent reviewer demo, sealed on-chain settings, Chainlink CRE oracle, Solana and Midnight families.

## 6. Non-goals

- Not a DEX, bridge or trading interface.
- Not a custodian: Baret never holds a user's keys or funds (the EVM/Casper vaults are owned by the user's account).
- Not "works on any chain by pasting an RPC": every chain is listed, tested and documented before it is enabled.

## 7. Success criterion (the "magic moment")

A person with no technical knowledge tries a risky payment in the check on the landing and within 30 seconds feels: "I almost lost my money; Baret stopped it, and I understand why."

## 8. Glossary

| Term | Meaning |
|---|---|
| **Family** | A group of chains sharing one transaction model and one adapter (EVM, Stellar, Casper) |
| **Adapter** | The package that teaches the engine one family: decode, simulate, effects, family detectors, wallet operations |
| **Effects** | The chain-agnostic description of what a transaction does (balance changes, allowances, authority changes, counterparties) |
| **Finding** | One detector result: a code, values, severity, and whether it blocks under the policy |
| **Verdict** | The engine's answer: decision + findings + effects + confidence + expiry |
| **GuardPolicy** | The owner's rules, as JSON; templates `strict`, `balanced`, `permissive` |
| **Spend limit** | The on-chain bound on what an agent may pay (vault or policy signer) |
| **x402** | HTTP 402-based payments for agents and APIs |
| **CAIP-2 / -10 / -19** | Chain-agnostic identifiers for chains, accounts and assets |
