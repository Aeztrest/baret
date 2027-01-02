import { TERMS_VERSION } from "@baret/content";
import { type AccountRow, type Store, SUBSCRIPTION_STATUSES } from "@baret/store";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { type PaddleClient, PaddleError, verifyPaddle } from "./paddle.js";
import type { PaddleCatalog } from "./paddle-catalog.js";

/**
 * Paid plans (TP.10, ADR-0036). Paddle takes the payment and keeps the card; the API opens a
 * checkout for the signed-in account and learns the outcome only from Paddle's signed webhook.
 * No answer to the browser ever changes a plan.
 */
export const BILLING_WEBHOOK_PATH = "/v1/billing/paddle";
const PREFIX = "/v1/account/billing";

export type BillingStore = Pick<
  Store,
  "applySubscription" | "accountSubscription" | "termsAcceptedAt" | "hasIdentity"
>;

export interface Billing {
  paddle: Pick<
    PaddleClient,
    "createCheckout" | "portalUrl" | "previewChange" | "changePlan" | "keep"
  >;
  environment: "sandbox" | "live";
  catalog: PaddleCatalog;
  testers: Testers;
}

/** Sign-in identities (`github:<numeric id>`) plans are on sale to; null: everyone. */
export type Testers = readonly string[] | null;

async function onSaleTo(
  testers: Testers,
  store: Pick<Store, "hasIdentity">,
  accountId: string,
): Promise<boolean> {
  return testers === null || store.hasIdentity(accountId, testers);
}

type SendError = (reply: FastifyReply, status: number, code: string, message: string) => unknown;

const isPaid = (status: string) =>
  status === "active" || status === "trialing" || status === "past_due";

/** What the dashboard shows and opens the checkout with; null: nothing is on sale to it. */
export async function billingView(billing: Billing, store: BillingStore, accountId: string) {
  if (!(await onSaleTo(billing.testers, store, accountId))) return null;
  const s = await store.accountSubscription(accountId);
  return {
    provider: "paddle",
    environment: billing.environment,
    clientToken: billing.catalog.clientToken,
    plans: Object.keys(billing.catalog.prices),
    subscription: s
      ? {
          plan: s.plan,
          status: s.status,
          renewsAt: s.renews_at?.toISOString() ?? null,
          endsAt: s.ends_at?.toISOString() ?? null,
        }
      : null,
  };
}

const planBody = z.object({ plan: z.string() }).strict();

export function registerBilling(
  app: FastifyInstance,
  deps: {
    store: BillingStore;
    billing: Billing;
    signedIn: (req: FastifyRequest, reply: FastifyReply) => Promise<AccountRow | null>;
    fromSite: (req: FastifyRequest, reply: FastifyReply) => boolean;
  },
  sendError: SendError,
): void {
  const { store, fromSite } = deps;
  const { paddle, catalog } = deps.billing;

  /** The signed-in account, if plans are on sale to it; else a reply already sent. */
  async function buyer(req: FastifyRequest, reply: FastifyReply): Promise<AccountRow | null> {
    const account = await deps.signedIn(req, reply);
    if (!account || (await onSaleTo(deps.billing.testers, store, account.id))) return account;
    sendError(reply, 404, "not_found", "no plan is on sale to this account");
    return null;
  }

  /** The price of the plan the body names, or a reply already sent (400). */
  function priceOf(req: FastifyRequest, reply: FastifyReply): string | null {
    const plan = planBody.safeParse(req.body).data?.plan ?? "";
    const price = Object.hasOwn(catalog.prices, plan) ? catalog.prices[plan] : undefined;
    if (price) return price;
    sendError(reply, 400, "invalid_request", "`plan` must be a plan on sale");
    return null;
  }

  function failed(req: FastifyRequest, reply: FastifyReply, err: unknown) {
    if (!(err instanceof PaddleError)) throw err;
    if (err.code?.includes("payment_declined")) {
      return sendError(reply, 402, "payment_declined", "the card was declined; nothing changed");
    }
    req.log.error({ err, paddleCode: err.code }, "Paddle call failed");
    return sendError(reply, 502, "billing_unavailable", "the payment provider did not answer");
  }

  app.post(`${PREFIX}/checkout`, async (req, reply) => {
    if (!fromSite(req, reply)) return;
    const account = await buyer(req, reply);
    if (!account) return;
    const price = priceOf(req, reply);
    if (!price) return;
    if (!(await store.termsAcceptedAt(account.id, TERMS_VERSION))) {
      return sendError(reply, 403, "terms_not_accepted", "accept the terms first");
    }
    const current = await store.accountSubscription(account.id);
    if (current && isPaid(current.status)) {
      return sendError(reply, 409, "already_subscribed", "change the plan you have instead");
    }
    try {
      return reply.code(201).send({
        transactionId: await paddle.createCheckout(price, account.id),
      });
    } catch (err) {
      return failed(req, reply, err);
    }
  });

  app.post(`${PREFIX}/portal`, async (req, reply) => {
    if (!fromSite(req, reply)) return;
    const account = await buyer(req, reply);
    if (!account) return;
    const current = await store.accountSubscription(account.id);
    if (!current) return sendError(reply, 404, "not_found", "this account has no subscription");
    try {
      return { url: await paddle.portalUrl(current.customer_id) };
    } catch (err) {
      return failed(req, reply, err);
    }
  });

  /** The subscription a change applies to, or a reply already sent. */
  async function changeable(account: AccountRow, reply: FastifyReply) {
    const current = await store.accountSubscription(account.id);
    if (!current || !isPaid(current.status)) {
      sendError(reply, 404, "not_found", "this account has no running subscription");
      return null;
    }
    // Paddle refuses both; say which, so the page can tell the owner what to do.
    if (current.status === "past_due") {
      sendError(reply, 409, "payment_due", "the last renewal is unpaid; update the card first");
      return null;
    }
    if (current.ends_at) {
      sendError(reply, 409, "subscription_ending", "the plan is cancelled; keep it first");
      return null;
    }
    return current;
  }

  // The page asks for the amount first, shows it, and changes only after the owner's yes.
  for (const step of ["preview", "change"] as const) {
    app.post(`${PREFIX}/${step}`, async (req, reply) => {
      if (!fromSite(req, reply)) return;
      const account = await buyer(req, reply);
      if (!account) return;
      const price = priceOf(req, reply);
      if (!price) return;
      const current = await changeable(account, reply);
      if (!current) return;
      if (catalog.prices[current.plan] === price) {
        return sendError(reply, 409, "already_subscribed", "this is the plan you have");
      }
      try {
        if (step === "preview") return { change: await paddle.previewChange(current.id, price) };
        await paddle.changePlan(current.id, price);
        // The plan itself moves when Paddle's webhook says so.
        return reply.code(202).send({ status: "accepted" });
      } catch (err) {
        return failed(req, reply, err);
      }
    });
  }

  app.post(`${PREFIX}/keep`, async (req, reply) => {
    if (!fromSite(req, reply)) return;
    const account = await buyer(req, reply);
    if (!account) return;
    const current = await store.accountSubscription(account.id);
    if (!current?.ends_at || !isPaid(current.status)) {
      return sendError(reply, 404, "not_found", "no cancellation is waiting");
    }
    try {
      await paddle.keep(current.id);
      return reply.code(202).send({ status: "accepted" });
    } catch (err) {
      return failed(req, reply, err);
    }
  });
}

export interface BillingWebhookDeps {
  secret: string;
  catalog: PaddleCatalog;
  store: Pick<Store, "applySubscription" | "hasIdentity">;
  testers: Testers;
  /** Unix seconds; the clock the signature's timestamp is compared with. */
  now?: () => number;
}

const time = z.iso.datetime({ offset: true }).transform((v) => new Date(v));
const subscriptionEvent = z.object({
  event_id: z.string(),
  occurred_at: time,
  data: z.object({
    id: z.string(),
    status: z.enum(SUBSCRIPTION_STATUSES),
    customer_id: z.string(),
    next_billed_at: time.nullable(),
    scheduled_change: z
      .object({ action: z.enum(["cancel", "pause", "resume"]), effective_at: time })
      .nullable(),
    items: z.array(z.object({ price: z.object({ id: z.string() }) })).min(1),
    custom_data: z.object({ account_id: z.uuid() }),
  }),
});

/**
 * Paddle's webhook. Anything but 2xx makes Paddle send the event again (about two days when
 * live), so an event Baret cannot apply is answered with an error and logged, never dropped.
 */
export async function registerBillingWebhook(
  app: FastifyInstance,
  deps: BillingWebhookDeps,
  sendError: SendError,
): Promise<void> {
  const planOf = new Map(Object.entries(deps.catalog.prices).map(([plan, price]) => [price, plan]));
  // Own scope: here the body is kept as raw bytes, because the signature is over them.
  await app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => {
      done(null, body);
    });
    scope.post(BILLING_WEBHOOK_PATH, async (req, reply) => {
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const header = req.headers["paddle-signature"];
      if (
        !verifyPaddle(
          deps.secret,
          typeof header === "string" ? header : undefined,
          raw,
          deps.now?.(),
        )
      ) {
        return sendError(reply, 401, "unauthorized", "missing or invalid webhook signature");
      }
      let body: unknown;
      try {
        body = JSON.parse(raw.toString("utf8"));
      } catch {
        return sendError(reply, 400, "invalid_request", "the body is not JSON");
      }
      const type = z.object({ event_type: z.string() }).safeParse(body).data?.event_type ?? "";
      if (!type.startsWith("subscription.")) return { status: "ignored" };

      const event = subscriptionEvent.safeParse(body);
      const plan = event.data?.data.items.map((i) => planOf.get(i.price.id)).find(Boolean);
      if (!event.success || !plan) {
        // Paths only: the event itself can hold a customer's details.
        const why = event.success
          ? "unknown price"
          : event.error.issues.map((i) => i.path.join("."));
        req.log.error({ type, why }, "Paddle event not understood");
        return sendError(reply, 422, "event_not_understood", "the event could not be read");
      }
      const s = event.data.data;
      // The client token is public, so anyone can open a checkout that names any account.
      if (!(await onSaleTo(deps.testers, deps.store, s.custom_data.account_id))) {
        req.log.warn({ event: event.data.event_id, type }, "Paddle event for a non-tester");
        return { status: "ignored" };
      }
      const change = s.scheduled_change;
      const outcome = await deps.store.applySubscription({
        id: s.id,
        accountId: s.custom_data.account_id,
        customerId: s.customer_id,
        plan,
        status: s.status,
        renewsAt: s.next_billed_at,
        endsAt: change && change.action !== "resume" ? change.effective_at : null,
        occurredAt: event.data.occurred_at,
      });
      const facts = { event: event.data.event_id, type, subscription: s.id, plan, outcome };
      if (outcome === "unknown_account") {
        req.log.error(facts, "Paddle event for an account that does not exist");
        return sendError(reply, 422, "unknown_account", "no such account");
      }
      req.log.info({ ...facts, status: s.status }, "subscription event");
      return { status: outcome };
    });
  });
}
