import { guardPolicySchema, type PaymentRequirements } from "@baret/core";
import type { LedgerView, Store } from "@baret/store";
import type { FastifyBaseLogger } from "fastify";
import { OwnerUnreachableError } from "./owner-mail.js";
import { StoreNotReadyError } from "./store-gate.js";

/**
 * The approaching-limit alert (TB.24g-4): when an allowed payment brings a managed key's
 * spending of the last 24 hours to the owner's share of the daily cap (`alertAtPercent`),
 * the owner gets one e-mail per asset and 24 hours. It never changes a verdict: a failure
 * is logged and the next payment tries again.
 */
export interface CapAlert {
  keyId: string;
  keyLabel: string;
  chain: string;
  asset: string;
  /** Base units, this payment included. */
  spent: string;
  cap: string;
}

export interface CapAlertDeps {
  store: Pick<Store, "claimCapAlert" | "releaseCapAlert">;
  notify(alert: CapAlert): Promise<void>;
}

/** What the owner should be told, or null while the spending is below their share. */
export function capAlertFor(o: {
  policy: unknown;
  payment: Pick<PaymentRequirements, "asset" | "amount">;
  spent: LedgerView["spent"];
}): { spent: string; cap: string } | null {
  // A template sets no share, so only a policy given in full can ask for the alert.
  const policy = guardPolicySchema.safeParse(o.policy);
  if (!policy.success) return null;
  const same = (a: string) => a.toLowerCase() === o.payment.asset.toLowerCase();
  const cap = policy.data.core.x402.caps.find((c) => same(c.asset));
  if (!cap || cap.perDay === null || cap.alertAtPercent === null) return null;
  const spent = o.spent
    .filter((s) => same(s.asset))
    .reduce((sum, s) => sum + BigInt(s.amount), BigInt(o.payment.amount));
  if (spent * 100n < BigInt(cap.perDay) * BigInt(cap.alertAtPercent)) return null;
  return { spent: spent.toString(), cap: cap.perDay };
}

export async function sendCapAlert(
  deps: CapAlertDeps,
  o: {
    key: { id: string; label: string };
    policy: unknown;
    payment: Pick<PaymentRequirements, "network" | "asset" | "amount">;
    spent: LedgerView["spent"];
    at: Date;
    log: Pick<FastifyBaseLogger, "error" | "info">;
  },
): Promise<void> {
  try {
    const due = capAlertFor(o);
    if (!due) return;
    const { asset, network } = o.payment;
    if (!(await deps.store.claimCapAlert(o.key.id, asset, o.at))) return;
    try {
      await deps.notify({ keyId: o.key.id, keyLabel: o.key.label, chain: network, asset, ...due });
    } catch (err) {
      await deps.store.releaseCapAlert(o.key.id, asset, o.at);
      throw err;
    }
  } catch (err) {
    if (err instanceof StoreNotReadyError) return;
    if (err instanceof OwnerUnreachableError) {
      o.log.info({ key: o.key.id }, "cap alert not sent: the owner confirmed no address");
      return;
    }
    o.log.error({ err, key: o.key.id }, "cap alert not sent");
  }
}
