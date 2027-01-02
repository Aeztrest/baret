# 0041 — How plans are sold through Paddle

Status: Accepted (built by the owner's order to set Paddle up, 2026-12-30)
Date: 2026-12-30
Deciders: Ezgin (owner)

## Context

ADR-0036 chose Paddle as the seller of the monthly plans. What was open is who decides that an account is on a plan, what Baret keeps about a customer who pays, and how Paddle's checkout gets onto a dashboard that loads no script from another server.

## Decision

1. **Only Paddle's signed webhook changes a plan.** The page can say that a payment finished; it cannot open anything. Events are applied by the time they happened, so repeats and late ones do no harm.
2. **The API makes the checkout's transaction** for the signed-in account. The page gets its id and opens Paddle's overlay on the dashboard.
3. **Baret keeps ids, not people:** the subscription's and the customer's id at Paddle, the plan, the status and two dates. The card, the name, the address and the invoices stay at Paddle, and its portal shows them.
4. **A change of plan is settled at once**, for the rest of the month, after the owner has seen the amount. A declined card changes nothing. A failed renewal keeps the plan while Paddle retries.
5. **Paddle's script is loaded from Paddle**, because it handles card details and may not be bundled; only on the dashboard and only when an owner goes to pay.
6. **A test card never opens a plan to the public.** Anyone can pay in the sandbox with a published test card. So production takes a sandbox key only with `PADDLE_TESTERS`, the sign-in identities that may buy; the webhook checks them too, because Paddle's client token is public and anyone can open a checkout that names any account. Only production takes a live key, which sells to everyone.
7. **Prices are before tax** (owner, 2026-12-30; `tax_mode: external` on every Paddle price). Paddle adds the buyer's tax at the checkout. The amount shown before a change of plan is Paddle's own and includes the tax.

## Consequences

- If the webhook does not arrive, a customer has paid and is still on Free until Paddle's next try. The page says so and asks not to pay twice; an event that could not be applied is an error in Sentry.
- Price ids and the public token are in the code (`apps/api/src/paddle-catalog.ts`), one set per Paddle account. A new price is a release.
- Plans can be sold in production only after Paddle approves the live account, its catalogue is filled in, and the public pages stop saying "not on sale yet" and name Paddle.

## Alternatives considered

- **Let the page report the payment.** Faster on screen, and anyone could give themselves a plan.
- **Paddle's hosted checkout page.** No foreign script, but the customer leaves the dashboard; it stays an option if the script is blocked often.
- **Our own screens for the card, invoices and cancelling.** More to build and to keep correct than a link to the portal.
