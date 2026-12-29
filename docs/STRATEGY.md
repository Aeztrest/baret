# Baret — Strategy

Status: **accepted** (written 2026-12-08 from the code, `docs/PRODUCT.md` and the research below; the owner accepted the thesis, the chain waves, Baret Attest and a public benchmark on 2026-12-08, asked for the largest threat database Baret can build, and put a second RPC provider off for now)
Last verified: 2026-12-08

Where Baret wants to be, why it wins there, and the order of work that gets it there. `docs/PRODUCT.md` says what Baret is; this file says how it becomes the best product in its category. The tasks are in `TASKS.md` → "Phase B".

Research behind it (outside the repo, 2026-12-07): a survey of transaction-security APIs, wallet protections, clear signing, on-chain enforcement and agent payments, with sources. Its main facts are repeated here where a decision rests on them.

## 1. Where Baret stands (2026-12-08)

- **Live on staging:** EVM (Ethereum, Base, Monad, Monad testnet) and NEAR (mainnet, testnet). Stellar and Casper exist in the legacy repos only (Phase 3, Phase 4).
- **What a check does:** decode, simulate at a block (`eth_call`, `eth_estimateGas`, `debug_traceCall` with logs on EVM; a preflight on NEAR), derive effects, run detectors, apply the owner's policy, answer `safe` / `caution` / `blocked` with codes, fail-closed. EIP-712 signatures are decoded (Permit, Permit2, Seaport, EIP-3009); an x402 authorization is checked against its 402 and the transfer is tried from the payer (ADR-0022). Policies hold x402 caps per payment, hour and day, an asset list and merchant origins.
- **Product surface:** the API with managed keys, plans, usage, reputation lookups and a threat feed; `/docs`; GitHub and Google sign-in. No MCP server yet; the npm SDK is an old build (TP.20).
- **Proof:** a benchmark of 47 real transactions with known answers, 47/47 on staging (2026-12-07).

## 2. The market in one paragraph

Every competitor covers one layer. **Threat-intelligence APIs** (Blockaid, GoPlus, Hypernative) know the most about attackers, but their answer is advice. **Custody policy engines** (Coinbase CDP, Turnkey, Privy) enforce, but only for keys they hold, only on transaction fields, and CDP accepts what no rule covers. **On-chain modules** (Safe guards, Zodiac Roles, ERC-7579 sessions, ERC-7710 caveats) restrict the call, not its result. **Outcome enforcement** (post-state assertions) exists only on Solana (Lighthouse, in Phantom) and as a sequencer layer on one rollup (Phylax). **Intent standards** (AP2 mandates, Mastercard Verifiable Intent) prove what a user allowed but never compare it with what the transaction does. Stand-alone simulation is no longer a business: Blowfish's outside service closed after Phantom bought it, and Alchemy retired its simulation APIs on 2026-09-30. No vendor publishes an independently checked accuracy figure, and none scans NEAR or Casper.

## 3. The thesis: from advice to guarantee

Baret wins by being the only layer that does all four, for any custodian, on many chains:

1. **Understands** what a transaction or signature will do (simulation and decoding; competitors do this too).
2. **Compares it with what the owner and the agent meant** (policy, mandate, stated intent, the 402; nobody does this in one verdict).
3. **Signs its answer** so a wallet, a smart account or a contract can check it (security cosigners exist only for custodians).
4. **Makes the chain hold it**: the transaction reverts if its outcome differs from what Baret approved (only Solana has this today, and only for balances).

One sentence for the deck: *Other tools tell you a transaction looks safe; Baret makes the chain refuse it if it is not what you approved.*

The database is part of the bet, not outside it (owner, 2026-12-08): Baret builds the largest threat database it can. Blockaid's head start comes from distribution: it sees the traffic of the wallets that embed it (MetaMask, Coinbase and others; billions of scanned transactions by its own count). Baret cannot copy that before it has the same customers, so it grows its data from sources that do not need them: it watches the chains itself (new contracts, drainer patterns, poisoning campaigns, malicious EIP-7702 delegates, honeypot tokens), takes in every public and citable list, scans phishing domains, accepts community reports with evidence, and adds what its own checks find. Pillar 6 says how.

## 4. Product pillars

Six pillars. Each lists what it adds, why it matters, and its tasks.

### Pillar 1 — Verdicts the chain enforces (Baret Attest)

- **Signed verdicts.** Each verdict carries an EIP-712 (and per-family) signature over `{chain, account, transaction or user-operation hash, decision, policy hash, assertions hash, expiresAt}`. The key lives in Render for now (ADR-0027), later in a KMS or a TEE whose attestation binds it to the code. Libraries in `@baret/guard` verify it. → TB.6 (ADR), TB.7.
- **Post-state assertions.** The simulation's effects become assertions (balance after ≥ x, allowance after ≤ y, no new owner) that run on chain at the end of the transaction. A state change between check and inclusion makes the transaction revert instead of draining the account. → TB.8.
- **Enforcement points per family:** a Safe guard and an ERC-7579 hook on EVM; the `__check_auth` policy signer on Stellar; Lighthouse-style assertions on Solana; the vault contract on NEAR and Casper. Each has an owner escape hatch with a time delay, so a Baret outage never freezes funds. → TB.8, then per family.
- **Why first among the bets:** it is the gap every competitor leaves open, it turns the existing spend-limit contracts into a product line, and it answers the strongest objection to Baret ("an agent can ignore the API").

### Pillar 2 — The intent firewall for agents

- **The owner decides the price, not the 402.** Expected payees and prices per merchant, a first-payment caution, budgets per agent, x402 `upto` and Permit2 schemes. Today a hostile server that names its own `payTo` and price passes within the caps. → TB.3.
- **Intent versus effect.** The agent states what it means to do (pay 0.10 USDC to shop.example; swap 1 ETH for at least 2,900 USDC); Baret compares the stated intent, the owner's mandate (AP2, Verifiable Intent), the dApp's ERC-7730 descriptor and the 402 with the simulated effect, and blocks a mismatch. This is the defence against prompt injection that changes the transaction, not the words. → TB.9, TB.10.
- **Sign-in and message checks:** a SIWE / SIWx message for another domain than the one the agent talks to is blocked (a critical x402 SDK flaw of 2026-10). → TB.4.
- **Where agents are:** an MCP server, plugins for agent frameworks, `@baret/agent-kit`, and pay-per-check over x402 so an agent needs no account. → T2.7, T2.8, TP.11, TB.11.

### Pillar 3 — Detection that beats the incumbents where it counts

- **Address poisoning against the user's own history.** None of 53 wallets tested in 2025 does it; the rule is published (≥ 3 leading and ≥ 4 trailing characters equal to a real past counterparty, with the poisoning transfer's timing). → TP.19.
- **Simulation that is hard to fool.** Real fee fields, the next block's number and time, the block the verdict was computed at in the answer; red-pill contracts look for exactly the gaps a plain `eth_call` leaves. → TB.1.
- **Data that fills itself.** Reported lists seeded from public datasets (7702 delegators, the USENIX poisoning set, published drainers) with a source per entry; then the check log's own signals across customers once the privacy review allows it. → TB.2, TB.13.
- **Coverage of the newest vectors** as they appear: EIP-7702 authorizations signed outside a transaction (`chainId = 0` replays across chains), new signature types, token-metadata prompt injection aimed at agents. → TB.5.

### Pillar 4 — Every chain where money moves

Breadth is a moat only if each chain is real: listed, tested with real cases and documented (`docs/PRODUCT.md` §6). Two things make that fast:

- **Chains inside a family are data.** A new EVM chain is a registry file, well-known contracts from public sources, a trace-capable RPC and benchmark cases. → TB.12.
- **A family is one adapter plus a conformance suite.** A shared test suite that every adapter must pass (decode, effects, detectors, fail-closed paths, benchmark minimum) turns a new family from a project into a checklist. → TB.14, T3.7.

The proposed order (§5) follows where agent and stablecoin payments happen, where no competitor scans, and where a grant or a legacy build lowers the cost.

### Pillar 5 — Trust you can check

- **Baret Bench:** a public benchmark protocol and results page: frozen cases with transaction hashes and blocks, a three-way confusion matrix (`caution` counted apart), a held-out set, growth to about 300 harmful and 3,000 benign cases per release by replaying real incidents at their block. No competitor publishes this. → TB.15.
- **Availability:** a public status page and latency targets per chain → TB.16. A second RPC provider per chain with failover (TP.25) is put off for now (owner, 2026-12-08); until then a QuickNode outage makes every EVM verdict `blocked`.
- **Audits** of every contract that enforces anything (T6.1), before any mainnet claim.

### Pillar 6 — The largest threat database Baret can build

The goal: for every chain Baret serves, know about a malicious address, contract, token, delegate or domain before a customer's user meets it.

- **Chain watchers.** A job per chain reads new blocks and flags, with evidence: new contracts whose code matches known drainer kits (bytecode similarity), unlimited approvals and Permit2 grants to fresh wallets that then sweep funds, address-poisoning campaigns (zero-value and dust transfers from look-alike addresses), EIP-7702 delegates that sweep, honeypot and fake tokens. → TB.17, TB.18.
- **Ingest every public source.** Open datasets and lists (academic sets, public scam and phishing lists, sanctions lists, chain foundations' advisories), each entry with its source, licence and date; a refresh schedule. → TB.2, TB.19.
- **Domains and dApps.** Phishing domain feeds and look-alike domain detection for the origins agents and wallets talk to; the origin is already part of x402 policy. → TB.20.
- **Community and partner reports.** A report endpoint with evidence (transaction hash, screenshot), reviewed before it changes a verdict; partners (wallets, auditors, chain foundations) feed in by API. → TB.21.
- **The check log.** Signals from every customer's checks once the privacy review allows it. → TB.13.
- **Quality rules.** Every entry has a source, a confidence and a first-seen date; an entry with no evidence never blocks alone; false positives are reviewed and removed. Coverage is measured: share of addresses behind public losses that Baret knew before the loss.

## 5. Chain plan

Proposed order; the owner confirms it (D14). Each step ships with benchmark cases on mainnet where Baret serves the chain.

| Wave | Chains | Why | Cost |
|---|---|---|---|
| **1 — EVM breadth** (configuration) | Arbitrum, Optimism, Polygon PoS, BNB Chain, Avalanche C-Chain, Arc, HyperEVM | x402 and stablecoin payment traffic; Arc grant in progress; each is a registry file once its RPC answers `debug_traceCall` | S each |
| **2 — Families already built elsewhere** | Stellar (Phase 3), Solana (BLACKTHORN), Casper (Phase 4) | Legacy builds exist (Stellar: hackathon prize and Instawards); Solana is the second x402 network; Stellar has a live mainnet policy signer | M–L each |
| **3 — Move** | Sui, Aptos | Native dry-runs return effects, a good fit for the adapter model; Blockaid scans Sui, no vendor was seen scanning Aptos | L |
| **4 — Payment rails** | Tron (USDT), TON, Bitcoin (PSBT checks) | Large stablecoin and retail volume; Blockaid scans Tron and Bitcoin, so Baret's edge there is policy and enforcement, not coverage; each needs research first | L each |
| **Later** | Cosmos SDK chains, Midnight, other EVM L2s on demand | By customer or grant | — |

A chain is not presented before it is live, and no chain leads the presentation (ADR-0020).

## 6. Roadmap

| When | Milestone | Main tasks |
|---|---|---|
| **Dec 2026 – Jan 2027** (pre-seed close 2027-01-31) | **Best-in-class checks**: the cheap gaps closed, the benchmark public, more EVM chains | TB.1–TB.5, TP.19, TB.12 (wave 1), TB.2 and TB.17 (data), TB.15 (protocol), TP.20 |
| **Q1 2027** | **Baret Attest**: signed verdicts and the first enforcing EVM module on testnet; intent API; MCP | TB.6–TB.11, T2.7, Stellar (Phase 3) |
| **Q2 2027** (investor milestone) | **Audited enforcement on mainnet**, paid API, production | T6.1, TP.14, TP.10, TP.11, Solana adapter |
| **H2 2027** | **Pilots and the threat network**; Move and payment-rail families | TB.13, TB.14, waves 3–4, licences |

## 7. How we know it is working

- Benchmark: cases per family, false-positive and false-negative rates with confidence bounds, published per release.
- Coverage: chains live, finding codes per attack family, share of 2025–2026 public loss vectors with a code.
- Enforcement: accounts protected by an enforcing module, transactions reverted by an assertion.
- Business: checks per month, paying developers, pilots, licences (targets in `docs/PRODUCT.md` §4).
- Reliability: verdict latency p95 per chain, uptime, share of verdicts blocked only because a source was down.

## 8. Decisions for the owner

| # | Decision | Recommendation |
|---|---|---|
| D14 | Chain order (§5) | **Accepted 2026-12-08**: waves as written |
| D15 | Baret Attest as the main bet for Q1 2027 | **Accepted 2026-12-08**; ADR first (TB.6) |
| D16 | Publish Baret Bench (cases and results) | **Accepted 2026-12-08** |
| D17 | A second RPC plan (TP.25) | **Not now** (owner, 2026-12-08); revisit before the first pilot |

## 9. Not doing

- Selling raw customer data (`docs/PRODUCT.md` §4): what is sold is derived from checks and public sources, never a customer's requests.
- An LLM in the decision. A model may explain Baret's codes; it never sets the verdict (token names and metadata can carry prompt injection).
- Enabling a chain because an RPC exists. Every chain is listed, tested and documented first.
- Claiming accuracy, mainnet or audits beyond what is published with proof.
