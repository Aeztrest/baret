# 0018 — Developers sign in with GitHub and manage their own keys

Status: Accepted (§1, GitHub only, amended by ADR-0019: Google as well)
Date: 2026-12-01
Deciders: Ezgin (owner), 2026-12-01 (D11)

## Context

Managed API keys (TP.3) are issued by the owner's CLI, and `/docs` asks developers to request one through a GitHub issue. The owner wants developers to sign in on usebaret.com and take their own keys (TP.9). The audience is developers; the site reaches the API through its own `/api` rewrite (`apps/web/vercel.json`), so the browser sees one origin.

## Decision

1. **Sign-in is GitHub OAuth** (owner, 2026-12-01). No password, no e-mail sending. No OAuth scope is asked for: Baret reads the public profile only (numeric id and login), never e-mail or repositories. *(E-mail and the `user:email` scope: superseded by ADR-0026.)*
2. **The API runs the flow** (`apps/api/src/auth.ts`): `GET /v1/auth/github` sends the browser to GitHub with a one-time `state` held in a short cookie; `GET /v1/auth/github/callback` checks it, exchanges the code, reads the user, and opens a session. Callback and every redirect go to `BARET_PUBLIC_URL` (the site), never to a URL from the request.
3. **Sessions live in the store** (ADR-0016): a random token in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie; only its SHA-256 is stored, with an expiry (30 days). Sign-out deletes the row.
4. **An account manages its own keys**: lists them, creates one (Free plan, at most 5 live), revokes one, reads one's usage. A key is shown once, as with the CLI. The owner's CLI and owner keys are unchanged.
5. **Changes need the site's origin**: account writes are `POST` / `DELETE` with a JSON body; a request whose `Origin` is not the site is refused, on top of `SameSite=Lax`.
6. Without `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` the routes answer 503 `sign_in_unavailable`; without a ready store, 503 `store_unavailable`.

## Consequences

- The store holds accounts (GitHub id and login) and sessions: personal data for the privacy review (TP.13), kept small on purpose.
- The owner creates a GitHub OAuth App per environment and sets its id and secret on Render.
- `/docs` can point to "Get a key" on the site once the `/account` page ships (TP.9's web part).
- One shared API serves usebaret.com today; when production gets its own API (TP.14), each needs its own OAuth App and `BARET_PUBLIC_URL`.

## Alternatives considered

- **E-mail magic link**: needs an e-mail provider, a sending domain and bounce handling, for an audience that has GitHub anyway. Can be added later beside GitHub.
- **A hosted auth service** (Auth0, Clerk, Supabase Auth): a vendor and its SDK for one button; the store already holds the rest.
- **Keys by hand only**: what the owner asked to move away from.
