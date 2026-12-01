# 0019 — Google sign-in beside GitHub

Status: Accepted
Date: 2026-12-01
Deciders: Ezgin (owner), 2026-12-01
Amends: ADR-0018 §1 (sign-in was GitHub only)

## Context

ADR-0018 made GitHub the only way to sign in on usebaret.com. Before the first developer signed in, the owner asked for Google as well: not every buyer of a security API (a PSP, a compliance team) has a GitHub account.

## Decision

1. **Two providers, one flow.** `/v1/auth/:provider` and `/v1/auth/:provider/callback` serve `github` and `google` (`apps/api/src/oauth.ts`). Each is on when its client id and secret are set; `GET /v1/auth/providers` tells the site which buttons to show.
2. **Google asks for `openid email` only.** Baret keeps Google's stable user id (`sub`) and the e-mail, shown as the account's name. GitHub is unchanged: no scope, the numeric id and the login.
3. **Accounts are reached through identities** (`identities`: provider + the provider's user id → account). The GitHub id moves out of `accounts` into it (migration 6); `accounts.login` becomes `name`.
4. **Accounts are never joined by e-mail.** The same person through GitHub and through Google has two accounts. Joining on an e-mail address would let whoever controls that address at one provider open the account made through the other.
5. **The OAuth `state` is bound to its provider** (`<provider>.<state>` in the cookie): a state from a GitHub sign-in cannot finish a Google one.

Everything else in ADR-0018 holds: sessions, cookies, the Origin check, the key limit, redirects only to `BARET_PUBLIC_URL`.

## Consequences

- The store holds an e-mail address for Google accounts: personal data for the privacy review (TP.13).
- The owner creates a Google OAuth client (Google Cloud console) beside the GitHub OAuth App, and sets `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` on Render.
- Linking a second provider to an existing account, if wanted later, needs a signed-in flow (sign in with one, then add the other), never a match on e-mail.

## Alternatives considered

- **Join accounts by verified e-mail**: simpler for a user with both, but one provider's account control would decide another's.
- **Google only, or e-mail magic links**: the owner asked for both providers; magic links still need an e-mail provider.
