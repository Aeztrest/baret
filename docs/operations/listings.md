# Listings and texts for other sites

Status: **in progress** (drafts, nothing submitted yet; TASKS.md TF.28)
Last verified: 2026-12-30

Search engines and AI assistants repeat what several sites say about a product. This page holds the texts to give those sites, so every listing says the same true thing. The owner submits them: each needs an account, an agreement to terms or a statement only the owner can make.

When a fact here changes (chains, free checks, staging, audit), change it here and in the listings that are out.

## Short texts

| Use | Text |
|---|---|
| Name | Baret |
| Tagline | Check it first. Then sign. |
| One sentence | Baret checks what an AI agent or a wallet is about to sign, before it signs, and answers safe, caution or blocked with the reasons. |
| One paragraph | Baret is payment security for AI agents and wallets. Your agent calls one API before it signs. Baret tries the payment without sending it, compares it with what was asked, applies your rules and answers safe, caution or blocked with the reasons. It works on nine EVM mainnets, Stellar and NEAR, and reads x402 payments. It never holds keys or money. The code is open source and 10,000 checks a month are free. The API is on staging and has not had an outside audit. |
| Categories | Security, developer tools, AI agents, blockchain |
| Alternatives to | Blockaid, GoPlus Security, Hypernative |
| Links | <https://usebaret.com>, <https://usebaret.com/docs>, <https://github.com/Aeztrest/baret>, <https://x.com/BuildOnBaret> |
| Logo | <https://usebaret.com/brand> |

## Where, and how

Read on 2026-12-30.

| Site | How to get in | What to know |
|---|---|---|
| x402 developer tools | The "List a tool" form at <https://github.com/x402-foundation/community-tools/issues/new/choose> | Only open source tools. The form asks you to confirm that the tool does its job without calling a service run by its vendor. `@baret/agent-kit` calls a Baret API, which anyone can run from this repository; decide whether that is a true yes before ticking it |
| SourceForge | The form at <https://sourceforge.net/software/vendors/new> | Asks for name, e-mail, company, title, year and place founded, logo, description, audience, and consent to terms and to messages from them |
| Alchemy dapp store | No form stated on <https://www.alchemy.com/dapps> | Its "Blockaid alternatives" page ranks for that search. Alchemy writes the listings itself, partly from requests |
| AlternativeTo | No route stated on its front page | An account is likely needed; not verified |

### Answers for the x402 form

- **Name:** Baret agent-kit
- **Table:** the form says a utility never touches `extensions`; `src/offer-receipt.ts` reads signed offers from it, so "Interoperable extension" may fit better than "Utility"
- **Website:** <https://usebaret.com/x402>
- **Description:** Checks an x402 payment against the 402 answer and the owner's rules before the agent signs it.
- **Languages:** TypeScript
- **Repository:** <https://github.com/Aeztrest/baret>
- **File with the x402 integration:** `packages/agent-kit/src/x402.ts`
- **Text in that file:** `export interface X402Payer`
- **Relation:** Maintainer

## Article: 111 transactions with known answers

For dev.to, Hashnode or the X account. Numbers are the run of 2026-12-29 (`apps/web/src/benchmark/summary.json`); take them from the newest run on the day it is posted.

> **We gave our payment check 67 harmful transactions. Here is what it did.**
>
> An AI agent that pays for things signs in a moment, and a signed blockchain payment cannot be taken back. Baret looks at the payment before the agent signs. We wanted a number for how well that works, so we wrote down the right answers first.
>
> The set has 111 transactions. 67 would lose money or control, or need a second look. 44 are ordinary: transfers, swaps and payments.
>
> **The harmful ones.** Baret blocked 59 and answered Caution on 8. It called none of them safe. Most of the eight are payments to a wallet nobody has ever used. That can be a thief or a new friend, so a person should decide.
>
> **The ordinary ones.** 31 were Safe, 12 were Caution and 1 was Blocked. The blocked one is an unlimited token approval that a well-known app asks for. Our default rules refuse unlimited approvals, whoever asks.
>
> **Payments that lie.** Some of the cases are x402 payments, where a website asks an agent for money. In one, the site asks for a payment to one address and the signature pays another. In another, the signature allows 100 times the price. Both were blocked, because the check compares what was asked with what is signed.
>
> **What this does not show.** We wrote the cases ourselves, and the set is small. Zero misses in 67 still leaves room for a real miss rate of up to about 5 percent. It says nothing about attacks we have not thought of. The API is on staging and has not had an outside audit.
>
> Every case, with its right answer and ours, is at usebaret.com/benchmark. The code that runs it is open. If you know a transaction that would fool it, open an issue.

## Post for X

> Your AI agent is about to pay. Do you know who gets the money?
>
> Baret checks the payment before it signs: right address, right amount, inside your rules. Then it says Safe, Caution or Blocked.
>
> 10,000 checks a month are free. usebaret.com
