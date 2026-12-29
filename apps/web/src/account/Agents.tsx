import { account } from "@baret/content";
import { T } from "@baret/web-ui/lib/type";
import { fill } from "@baret/web-ui/lib/util";
import { ArrowLeft } from "lucide-react";
import { type JSX, useEffect, useRef, useState } from "react";
import { Hold } from "../site/Hold.js";
import { type AccountKey, type Agent, type DaySpending, type Overview, revokeKey } from "./api.js";
import { BudgetMeters } from "./BudgetMeters.js";
import { pretty } from "./money.js";
import { Payments } from "./Payments.js";
import { RulesPanel } from "./RulesPanel.js";
import { SpendingChart } from "./Spending.js";
import { UsagePanel } from "./UsagePanel.js";
import { ago } from "./when.js";

/** The owner's agents: a card each, and one agent's page. An agent is a managed key. */
const copy = account.agents;
const day = (iso: string) => iso.slice(0, 10);

function seen(agent: Agent, now: string): string {
  if (agent.lastCheckAt) return fill(copy.seen, { when: ago(agent.lastCheckAt, now) });
  return agent.lastCheckDay ? fill(copy.seenDay, { date: agent.lastCheckDay }) : copy.never;
}

function checks(agent: Agent): string {
  const values = { checks: pretty(String(agent.checks30d)), blocked: String(agent.blocked30d) };
  // Null: the outcomes were not counted then, which is not "none blocked".
  return fill(agent.blocked30d === null ? copy.checks : copy.checksBlocked, values);
}

export function AgentCards({
  keys,
  overview,
  onOpen,
}: {
  keys: readonly AccountKey[];
  overview: Overview | null;
  onOpen: (id: string) => void;
}): JSX.Element {
  return (
    <ul className="agent-grid">
      {keys.map((k) => {
        const agent = overview?.agents.find((a) => a.keyId === k.id);
        const waiting =
          overview?.approvals.filter((a) => a.keyId === k.id && a.status === "pending").length ?? 0;
        return (
          <li key={k.id} className="panel agent-card">
            <div className="grid gap-1">
              <h3 className={T.h3}>
                {/* The whole card opens the agent; its name is the button. */}
                <button
                  type="button"
                  className="agent-open"
                  aria-label={fill(copy.open, { agent: k.label })}
                  onClick={() => onOpen(k.id)}
                >
                  {k.label}
                </button>
              </h3>
              {agent && overview ? <p className={T.small}>{seen(agent, overview.now)}</p> : null}
              {waiting > 0 ? (
                <p className="text-sm font-semibold">
                  {waiting === 1 ? copy.waitingOne : fill(copy.waiting, { count: String(waiting) })}
                </p>
              ) : null}
            </div>
            {agent ? (
              <>
                {agent.budgets.length === 0 ? (
                  <p className={T.body}>
                    {agent.rules.length === 0 ? copy.noLimits : copy.noSpending}
                  </p>
                ) : (
                  agent.budgets.map((b) => (
                    <BudgetMeters key={`${b.chain} ${b.asset}`} budget={b} />
                  ))
                )}
                <p className={`${T.small} mt-auto`}>{checks(agent)}</p>
              </>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function AgentPage({
  k,
  keys,
  overview,
  spending,
  onBack,
  onRevoked,
}: {
  k: AccountKey;
  keys: readonly AccountKey[];
  overview: Overview | null;
  spending: DaySpending[] | "failed" | null;
  onBack: () => void;
  onRevoked: () => void;
}): JSX.Element {
  const agent = overview?.agents.find((a) => a.keyId === k.id);
  const [busy, setBusy] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  // The list it replaces held the focus; the agent's name takes it.
  useEffect(() => title.current?.focus(), []);
  const revoke = async () => {
    setBusy(true);
    if (await revokeKey(k.id)) onRevoked();
    setBusy(false);
  };
  return (
    <div className="grid gap-12">
      <header className="grid gap-2">
        <div>
          <button type="button" className="text-link" onClick={onBack}>
            <ArrowLeft aria-hidden="true" className="size-4" />
            {copy.back}
          </button>
        </div>
        <h2 ref={title} tabIndex={-1} className={`${T.h2} !mb-0 [overflow-wrap:anywhere]`}>
          {k.label}
        </h2>
        <p className={T.small}>
          <code>{k.prefix}…</code> · {fill(account.keys.plan, { plan: k.plan })} ·{" "}
          {k.revokedAt
            ? fill(account.keys.revoked, { date: day(k.revokedAt) })
            : fill(account.keys.created, { date: day(k.createdAt) })}
          {agent && overview ? ` · ${seen(agent, overview.now)}` : ""}
        </p>
      </header>

      <section className="grid gap-5" aria-labelledby="agent-spending">
        <h3 id="agent-spending" className={T.h3Large}>
          {copy.spending}
        </h3>
        {!agent ? (
          overview ? (
            <p className={T.body}>{copy.unread}</p>
          ) : null
        ) : agent.budgets.length === 0 ? (
          <p className={T.body}>{agent.rules.length === 0 ? copy.noLimits : copy.noSpending}</p>
        ) : (
          <div className="agent-grid">
            {agent.budgets.map((b) => (
              <div key={`${b.chain} ${b.asset}`} className="panel">
                <BudgetMeters budget={b} detailed />
              </div>
            ))}
          </div>
        )}
        <SpendingChart spending={spending} keyId={k.id} />
      </section>

      {k.revokedAt ? null : (
        <section className="grid gap-5" aria-labelledby="agent-rules">
          <h3 id="agent-rules" className={T.h3Large}>
            {account.rules.title}
          </h3>
          <p className={`${T.body} max-w-[68ch]`}>{account.rules.body}</p>
          <RulesPanel keyId={k.id} />
        </section>
      )}

      <section className="grid gap-5" aria-labelledby="agent-payments">
        <h3 id="agent-payments" className={T.h3Large}>
          {account.payments.title}
        </h3>
        <Payments keyId={k.id} keys={keys} latest={overview?.latestPayment ?? null} />
      </section>

      <section className="grid gap-5" aria-labelledby="agent-checks">
        <h3 id="agent-checks" className={T.h3Large}>
          {copy.checksTitle}
        </h3>
        {agent ? <p className={T.body}>{checks(agent)}</p> : null}
        <UsagePanel k={k} />
      </section>

      {k.revokedAt ? null : (
        <section className="grid gap-4" aria-labelledby="agent-revoke">
          <h3 id="agent-revoke" className={T.h3Large}>
            {copy.revokeTitle}
          </h3>
          <p className={`${T.body} max-w-[68ch]`}>
            {copy.revokeBody} {copy.revokeWarning}
          </p>
          <div>
            <Hold
              tone="danger"
              label={account.keys.revoke}
              done={account.keys.revoking}
              yes={account.keys.confirm}
              no={account.keys.cancel}
              busy={busy}
              onConfirm={() => void revoke()}
            />
          </div>
        </section>
      )}
    </div>
  );
}
