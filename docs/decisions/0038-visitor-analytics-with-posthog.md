# 0038 — Visitor analytics with PostHog, only after a yes

Status: Accepted (owner, 2026-12-30)
Date: 2026-12-30
Deciders: Ezgin (owner)

## Context
The owner wants to see where visitors come from, where they leave, heatmaps, recordings, the effect of a change, and who is on the site now. Until today the site loaded no analytics, and `/privacy` said so. The site is also where customers see API keys, wallet addresses and payments, and where links from e-mails carry one-time tokens.

## Decision
1. **PostHog Cloud, EU region**, on the free plan: one tool covers traffic, heatmaps, recordings, funnels and experiments.
2. **Nothing runs without "Accept all".** The code is a separate chunk, imported after the answer. No answer, "Necessary only" and "Reject all" mean no analytics at all, not even anonymous counting. Withdrawing stops it and removes its cookies and storage.
3. **What may be sent is decided in one file** (`apps/web/src/analytics/privacy.ts`):
   - web addresses lose their query and fragment;
   - inputs are always masked;
   - on the dashboard, recordings mask every word, and every attribute that is not on a layout list; clicks are not captured with their text;
   - an element with `data-secret` (a new API key) is left out of recordings;
   - console lines, requests and canvases are never recorded, whatever the project's settings say;
   - pages opened with an e-mailed token load nothing.
4. **No script from another server.** The recorder is bundled from npm, and external loading is switched off.
5. **A signed-in customer is known by their account name** (GitHub username, or the Google e-mail address), because the owner wants to help a named customer. `/privacy` says so.

## Consequences
- The numbers cover only visitors who accept, so they are lower than the real traffic. Compare rates and trends, not totals.
- Browsers that block analytics block this too. There is no proxy around that.
- The free plan (read 2026-12-30): 1 million events and 5,000 recordings a month, one year of data, heatmaps for up to 3 pages.
- The dashboard's recordings show layout and movement, not words.
- PostHog receives the visitor's IP address, as any server does.
- `X-Frame-Options: DENY` stays, so PostHog cannot show the live site inside its heatmap view.
- A lawyer has not read the consent text yet (TP.13).

## Alternatives considered
- **Microsoft Clarity**: free without limits, but where the data is stored was not confirmed, and no experiments were found.
- **Plausible**: needs no cookies, but lists no heatmaps or recordings.
- **Cookieless counting for everybody else**: more complete totals, but "Reject all" would then not reject all.
