# 0032 — The signed-in owner decides approvals on the dashboard

Status: Proposed (built with TF.25; the owner accepts it with the merge)
Date: 2026-12-29
Deciders: Ezgin (owner)

## Context

A payment above the owner's `approveAbove` waits for a yes (TB.24g). Until now the only way to give it was the one-time link in an e-mail, whose token is the credential. The dashboard (TF.25) shows an owner their agents, so a request that waits has to show there too, and an owner looking at it should not have to go and find an e-mail within 15 minutes.

## Decision

1. **A signed-in owner can approve or reject a waiting request of their own key**: `POST /v1/account/approvals/:id` with `{ decision }`. The credential is the session (ADR-0018), with the site's `Origin` as for every other change. The request is found through the account, so another account's request answers 404.
2. **The rules of an approval do not change**: exactly its terms, 15 minutes to decide, used once within 15 minutes of the decision, one decision whichever way it came. The e-mail's link keeps working.
3. **The agent still cannot approve itself.** It holds an API key, and the account routes do not read API keys.
4. **A revoked key's requests cannot be decided.**
5. **A request whose e-mail could not be sent is taken back.** The agent was told no (503), so the dashboard must not offer it.
6. On the page, approving needs a hold, or a second press after a question, as on `/approve`.

## Consequences

- A stolen session can approve a payment. It could already remove `approveAbove` or every rule of the key (ADR-0024), so this adds no power, but the session is now worth more. A second factor for both is not built.
- An owner still needs a confirmed approval address: without one an agent's request is refused before it waits. Letting requests wait for the dashboard alone would leave an agent waiting on a page nobody may have open.

## Alternatives considered

- **Show requests, decide only by e-mail.** No new route, and the page would show a payment it cannot answer.
- **Hand the link's token to the page.** The token is stored only as its hash, so it cannot be shown again, and it should not be.
