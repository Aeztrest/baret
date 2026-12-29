# 0031 — One integrations page lists every chain

Status: Accepted (owner, 2026-12-29)
Date: 2026-12-29
Deciders: Ezgin (owner)

## Context
ADR-0020 made the chain demos equal peers and kept `/near` in the footer. The footer then named two chains out of fourteen, and no public page listed all of them beside how to integrate.

## Decision
`/integrations` is the one place on the site that lists the chains, from the registry, with the steps and a request for each family. The footer links to it and to no single chain. `/near` and `/stellar` stay as pages, in the header's menu and in search.

This changes one consequence of ADR-0020 ("it stays in the footer"); its decision stands.

## Consequences
- A new chain appears on the page by itself once its registry file exists. Until the API serves it, its id goes in `apps/web/src/site/not-served.json`, which keeps it out of every list of supported chains and names it as next.
- A new family needs a sample and a line on the page.

## Alternatives considered
- **A page per chain.** More addresses for search, but the same text fourteen times: search engines treat that as duplicates, and it goes stale fourteen times.
- **Only the table in `/docs`.** It has the ids, not the integration.
