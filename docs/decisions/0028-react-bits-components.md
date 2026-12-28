# 0028 — React Bits components in the web app, as copied source

Status: Accepted (the owner asked for React Bits on 2026-12-28)
Date: 2026-12-28
Deciders: Ezgin (owner)

## Context

The owner asked for the site to be enriched with components from reactbits.dev. React Bits is not a package: its components are meant to be copied. Its licence is MIT with the Commons Clause: free use in a commercial site or product, but the components may not be sold, sublicensed or redistributed on their own. This repository is public and MIT.

## Options

1. Write our own versions of the effects.
2. Copy the components unchanged into one folder with their licence.
3. Copy them and rework them in place.

## Decision

Option 2. They live in `apps/web/src/reactbits` with `LICENSE.md` beside them (source: DavidHDev/react-bits, commit 7b3b7c2). That folder is under its own licence, not the repository's MIT. The only change to a file is a first line that turns type checking off; Biome skips the folder. Pages use them through wrappers of ours (`HexField`, `Card`, `Count`, `PayeeBoard`), where reduced motion, a missing WebGL and screen readers are handled.

Only components that need nothing beyond `react` and `motion` are taken, so no new dependency comes in.

## Consequences

- The folder stays in the web app. It never moves to a published package, which would redistribute it.
- An update is a new copy from the source, not an edit.
- A new component goes in the table in `docs/architecture/frontend.md` §3a.
