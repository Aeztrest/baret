# 0030 — The dashboard lives on app.usebaret.com

Status: Accepted (the owner asked for a dashboard address on 2026-12-29 and left the name open)
Date: 2026-12-29
Deciders: Ezgin (owner)

## Context

A customer's keys, usage, rules and payment approvals were pages of the public site (`usebaret.com/account`, `/approve`), under a header that sells. The session cookie was sent to every page of that site.

## Options

1. Leave it under `/account`. No work, no address of its own.
2. A second app and Vercel project. A clean split, and two builds, two deployments and a copy of the design to keep in step.
3. One build served on two hosts, with redirects between them.

## Decision

Option 3. `usebaret.com` serves the public pages and `app.usebaret.com` the customer's: `/account`, `/account/confirm-email`, `/approve`. The name is `app`, not `dashboard`, because approvals and later billing live there too.

- `apps/web/vercel.json` redirects a page asked for on the wrong host, and `app.usebaret.com/` to `/account`. `src/site/hosts.ts` holds the same split for clicks inside the page: a link to the other host loads a document. A test compares the two. Localhost and other hosts serve everything.
- The customer's pages have their own frame (`src/layouts/AppChrome.tsx`).
- `BARET_PUBLIC_URL` is `https://app.usebaret.com`: sign-in callbacks, e-mail links and the one `Origin` allowed to change an account. The cookie stays host-only, so the public site never receives it.
- Baret's own sites are named in `BARET_OWN_ORIGINS`, so the live check on the public site stays out of the threat feed. `BARET_CORS_ORIGINS` is not used for this: setting it closes the API to every other browser origin.

## Consequences

- Everyone signed in on `usebaret.com` signs in once more. API keys are not affected.
- Links in e-mails already sent keep working: the browser carries the token (after `#`) through the redirect, and it reaches no server.
- A provider callback to `usebaret.com` is redirected to the app host, so signing in works before and after `BARET_PUBLIC_URL` changes. Account changes answer 403 (`origin_refused`) until it does, so change it right after the deploy.
- The redirects are Vercel's. No local run covers them; check them on the live hosts after the deploy.
