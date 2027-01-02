import { z } from "zod";
import type { Queryable, Sql } from "./sql.js";

/**
 * Paid subscriptions (TP.10). The payment provider is the source: a row is the newest event it
 * sent about one subscription, and an account's plan follows from its rows.
 */
export const SUBSCRIPTION_STATUSES = [
  "trialing",
  "active",
  "past_due",
  "paused",
  "canceled",
] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/** A failed renewal keeps the plan while the provider retries the card. */
const PAID = "('trialing', 'active', 'past_due')";

export interface SubscriptionEvent {
  id: string;
  /** The account named at checkout; used only the first time the subscription is seen. */
  accountId: string;
  customerId: string;
  plan: string;
  status: SubscriptionStatus;
  renewsAt: Date | null;
  /** When an ordered cancellation takes effect; null: none is ordered. */
  endsAt: Date | null;
  occurredAt: Date;
}

export const subscriptionRow = z.object({
  id: z.string(),
  customer_id: z.string(),
  plan: z.string(),
  status: z.enum(SUBSCRIPTION_STATUSES),
  renews_at: z.date().nullable(),
  ends_at: z.date().nullable(),
});
export type SubscriptionRow = z.infer<typeof subscriptionRow>;

/**
 * Records one event and sets the account's plan: the largest one it pays for, else Free.
 * Events come more than once and out of order, so an older one than the row changes nothing.
 * The account never moves: a later event naming another one keeps the first.
 */
export async function applySubscription(
  sql: Sql,
  e: SubscriptionEvent,
): Promise<"applied" | "stale" | "unknown_account"> {
  return sql.transaction(async (tx) => {
    const known = await tx.query("SELECT account_id FROM subscriptions WHERE id = $1", [e.id]);
    const accountId = known.rows[0]
      ? z.object({ account_id: z.string() }).parse(known.rows[0]).account_id
      : e.accountId;
    // One event of an account at a time, so two cannot each miss the other's row.
    const account = await tx.query("SELECT id FROM accounts WHERE id = $1 FOR UPDATE", [accountId]);
    if (!account.rows[0]) return "unknown_account";
    const { rows } = await tx.query(
      `INSERT INTO subscriptions
         (id, account_id, customer_id, plan, status, renews_at, ends_at, occurred_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO UPDATE SET
         customer_id = EXCLUDED.customer_id, plan = EXCLUDED.plan, status = EXCLUDED.status,
         renews_at = EXCLUDED.renews_at, ends_at = EXCLUDED.ends_at,
         occurred_at = EXCLUDED.occurred_at
       WHERE subscriptions.occurred_at <= EXCLUDED.occurred_at
       RETURNING id`,
      [
        e.id,
        accountId,
        e.customerId,
        e.plan,
        e.status,
        e.renewsAt?.toISOString() ?? null,
        e.endsAt?.toISOString() ?? null,
        e.occurredAt.toISOString(),
      ],
    );
    if (!rows[0]) return "stale";
    await tx.query(
      `UPDATE accounts SET plan = coalesce(
         (SELECT s.plan FROM subscriptions s JOIN plans p ON p.name = s.plan
          WHERE s.account_id = $1 AND s.status IN ${PAID}
          ORDER BY p.monthly_checks DESC NULLS FIRST LIMIT 1), 'free')
       WHERE id = $1`,
      [accountId],
    );
    return "applied";
  });
}

/** The subscription the account's plan comes from, else its newest ended one; null: never paid. */
export async function accountSubscription(
  q: Queryable,
  accountId: string,
): Promise<SubscriptionRow | null> {
  const { rows } = await q.query(
    `SELECT s.id, s.customer_id, s.plan, s.status, s.renews_at, s.ends_at
     FROM subscriptions s JOIN plans p ON p.name = s.plan
     WHERE s.account_id = $1
     ORDER BY (s.status IN ${PAID}) DESC, p.monthly_checks DESC NULLS FIRST, s.occurred_at DESC
     LIMIT 1`,
    [accountId],
  );
  return rows[0] ? subscriptionRow.parse(rows[0]) : null;
}
