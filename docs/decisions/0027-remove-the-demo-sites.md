# 0027 — The staged demo sites leave the web app

Status: Accepted (the owner asked for it on 2026-12-27)
Date: 2026-12-27
Deciders: Ezgin (owner)

## Context

The web app carried six staged dApps (Scrybe, NovaSwap, PixelDrop, OrbitYield, ClaimHub, LaunchPad) and a list of them at `/showcase`, ported from Metropolis for a consumer wallet. The product is now an API for agent payments (ADR-0015), and the landing itself runs a real check.

## Options

1. Keep the sites, out of the navigation.
2. Remove the sites and `/showcase`; keep the scenarios as a live regression of the API.
3. Remove the sites and `packages/demo-evm`.

## Decision

Option 2 (owner, 2026-12-27). The pages, their copy, pictures and wallet connection are gone, and their paths redirect to `/`. `packages/demo-evm` keeps the addresses, builders and scenarios, because `verify` sends them to a running API and reports any disagreement. `/near` and `/stellar` stay: they show a real agent with a real limit, not a staged site.

## Consequences

- The web app no longer connects a wallet and no longer depends on an EVM library.
- ADR-0010 still holds for the demo packages; its web wallet part no longer applies.
- The `showcase` entries in `packages/chains/deployments` stay: `verify`, the adapters' tests and the known-contract list read them.
- The code can be read in git history before this change.
