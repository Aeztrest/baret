# 0026 — Account e-mail: a verified address from sign-in, and mail to owners

Status: Accepted (the owner asked for e-mail on approvals on 2026-12-16 and for a welcome e-mail on sign-up on 2026-12-19, and merged it on 2026-12-19 after reading the sample e-mails)
Date: 2026-12-19
Deciders: Ezgin (owner)
Supersedes: ADR-0018 §1 in part ("no e-mail sending", "no OAuth scope"); ADR-0019 §2's "GitHub is unchanged: no scope"

## Context
ADR-0018 made sign-in GitHub OAuth with no scope and no e-mail sending: Baret read the public profile only. ADR-0019 added Google with `openid email`, keeping the e-mail as the account's name.

Two features now need to reach the owner by e-mail:
- Owner approval of x402 payments above a threshold (TB.24g). Silence must not be taken as a yes, so the owner has to get the request.
- A welcome e-mail when an account is created (owner, 2026-12-19).

GitHub gives no e-mail without a scope. Google gives one, but it is kept only as the account's name.

## Decision
1. **GitHub asks for `user:email` (read-only).** At sign-in Baret reads the address list and keeps only the primary address that GitHub has verified. An unreadable list leaves the account without an e-mail; it never fails the sign-in. Google is unchanged (`openid email`), and its e-mail is kept only when `email_verified` is true.
2. **The account keeps that e-mail** in `accounts.email` (migration 16), refreshed at each sign-in. A sign-in with no e-mail keeps the old one. Accounts are still never joined by e-mail (ADR-0019 §3).
3. **Mail Baret sends:**
   - **A welcome:** once, when the account is created, to `accounts.email`. A failed send never fails the sign-in.
   - **Approval requests:** only to a separate approval address (`accounts.approval_email`, migration 15). The owner sets it on the account page, and it takes effect only through a single-use link sent to it (24 hours, at most 5 links an hour). Approval mail never goes to an address the account could not prove.

   No newsletters, no marketing. The words live in `@baret/content` `shared/email`.
4. **Delivery is Zoho ZeptoMail's HTTP API** (EU account, `usebaret.com` verified with DKIM). SMTP is closed on Render's free plan. The key is `BARET_ZEPTOMAIL_TOKEN`, set on the host only. Without it, nothing is sent:
   - the welcome is skipped;
   - an approval address cannot be set;
   - approval requests answer 503, so a payment above the threshold stays blocked.
5. **The privacy policy says so before it applies:** what is kept, why mail is sent, and the processor (ZeptoMail).

## Consequences
- GitHub's consent screen now lists "read your e-mail addresses". Users signed in before the change grant it at their next sign-in. Until then their account has no e-mail and gets no welcome.
- Baret holds personal data it did not hold before (GitHub users' e-mail). A deletion request covers it like the rest of the account.
- A second processor handles personal data: Zoho ZeptoMail, EU.
