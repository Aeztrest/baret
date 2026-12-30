import type { AccountKey, Overview, OwnApproval } from "./api.js";
import { hasLimit, nearLimit } from "./money.js";

/** What the owner should look at, most urgent first. Data only; the words are in content. */
export type Attention =
  | { kind: "approval"; approval: OwnApproval }
  | { kind: "unreadable"; keyId: string; chain: string }
  | { kind: "near"; keyId: string; chain: string; window: "hour" | "day"; percent: number }
  | { kind: "noEmail" }
  | { kind: "noLimits"; keyId: string; chain: string };

export function attentionOf(
  o: Overview,
  keys: readonly AccountKey[],
  approvalEmail: string | null,
): Attention[] {
  const live = new Set(keys.filter((k) => !k.revokedAt).map((k) => k.id));
  const agents = o.agents.filter((a) => live.has(a.keyId));
  const asks = agents.some((a) => a.budgets.some((b) => b.approveAbove !== null));
  // One line per agent and chain, also when it spends several assets there.
  const unlimited = new Map<string, Attention>();
  for (const a of agents) {
    for (const b of a.budgets) {
      if (b.payments30d > 0 && !hasLimit(b)) {
        unlimited.set(`${a.keyId} ${b.chain}`, {
          kind: "noLimits",
          keyId: a.keyId,
          chain: b.chain,
        });
      }
    }
    // Rules nobody can read are not "no rules": said once, as unreadable.
    for (const r of a.rules) if (!r.readable) unlimited.delete(`${a.keyId} ${r.chain}`);
  }
  return [
    ...o.approvals
      .filter((a) => a.status === "pending")
      .map((approval) => ({ kind: "approval" as const, approval })),
    ...agents.flatMap((a) =>
      a.rules
        .filter((r) => !r.readable)
        .map((r) => ({ kind: "unreadable" as const, keyId: a.keyId, chain: r.chain })),
    ),
    ...agents.flatMap((a) =>
      a.budgets.flatMap((b) => {
        const near = nearLimit(b);
        return near ? [{ kind: "near" as const, keyId: a.keyId, chain: b.chain, ...near }] : [];
      }),
    ),
    ...(asks && approvalEmail === null ? [{ kind: "noEmail" as const }] : []),
    ...unlimited.values(),
  ];
}
