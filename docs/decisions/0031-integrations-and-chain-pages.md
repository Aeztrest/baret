# 0031 — One integrations page, and a page for every chain

Status: Accepted (owner, 2026-12-29)
Date: 2026-12-29
Deciders: Ezgin (owner)

## Context
ADR-0020 made the chain demos equal peers and kept `/near` in the footer. The footer then named two chains out of fourteen, no public page listed all of them beside how to integrate, and only NEAR and Stellar had pages.

## Decision
1. `/integrations` lists every chain the API serves, from the registry, with the steps and a request for each family. The footer links to it and to no single chain.
2. Every mainnet the API serves has a page: `/near`, `/stellar`, and `/chains/<name>` for the others. A testnet is on its mainnet's page.
3. A chain page holds what is true of that chain: its notes, its own benchmark cases with the wrong answers marked, a request that runs, its contracts and settings. General text stays on `/integrations`.

This changes one consequence of ADR-0020 ("it stays in the footer"); its decision stands.

## Consequences
- A chain in the registry that the API does not serve yet goes in `apps/web/src/site/not-served.json`: named as next on `/integrations`, no page, in no list of supported chains.
- Serving a new chain needs a page: `chainRoutes.test.ts` fails without one. The steps are in `docs/architecture/frontend.md` §3.
- A chain without benchmark cases cannot have a page.

## Alternatives considered
- **Only `/integrations`.** One page cannot answer a search for each chain by name.
- **The same page with the name changed.** Search engines drop near-copies, and it says nothing to a reader. Point 3 is there to prevent it.
