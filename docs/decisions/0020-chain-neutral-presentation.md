# 0020 — No chain leads the product's presentation

Status: Accepted
Date: 2026-12-03
Deciders: Ezgin (owner)

## Context
For NEAR HACKATHON 2026 (ADR-0011) the repository was shaped around NEAR: the README opened with a NEAR transaction and the hackathon write-up, `AGENTS.md` and `CLAUDE.md` sent every reviewer to the NEAR guide, the web header led with "NEAR agent" and the landing's actions all went to `/near` ("Agent first", 2026-11-14). The hackathon ended on 2026-12-03 without an award. Baret is a multichain product sold as an API (ADR-0015); a reader landing on the repository or the site now sees a NEAR project, which undersells the other families and misstates the product.

## Decision
1. **Shared surfaces are chain-neutral.** The README, `AGENTS.md`, `CLAUDE.md`, the web header, footer, landing and `/docs`, and product docs describe what Baret does for any chain. A chain is named only for a fact about one deployment (what is live where), and then every family in the same state is named alongside it, in the order of `docs/chains/README.md`.
2. **The primary action is the API** (ADR-0015): the header and landing lead to `/docs` and `/account`, not to a chain demo.
3. **Chain demos are equal peers.** A chain's demo, evidence and recorded runs live in its own docs (`docs/chains/<family>.md`, `docs/chains/<family>-demo.md`, the demo package README) and its own page; the shared surfaces link to them as one item in a list of chains, not as the headline.
4. **Hackathon material is history.** A hackathon's reviewer guide stays under `docs/hackathon/` with its result recorded, linked from the README's documentation list only.
5. Code, contracts and deployments are unchanged: the NEAR adapter, vault, blocklist, mainnet demo (ADR-0014) and `/near` stay.

## Consequences
- The NEAR walkthrough that filled the README moves to `docs/chains/near-demo.md`; nothing is deleted.
- `/near` leaves the header nav; it stays in the footer and in the chain list.
- A future hackathon for any chain follows point 4: its work goes into that chain's docs and page, and the README gains one line.
- When the EVM, Stellar or Casper demos get a page or a demo doc, they are linked the same way NEAR is.

## Alternatives considered
- **Keep NEAR first until another chain has an equal demo.** Rejected: it keeps telling readers Baret is a NEAR product, and the EVM showcase (six sites, Monad testnet) already exists.
- **Remove the NEAR material.** Rejected: the vault, blocklist and mainnet runs are real evidence; only their place changes.
