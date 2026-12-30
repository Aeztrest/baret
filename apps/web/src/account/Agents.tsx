import { account } from "@baret/content";
import { fill } from "@baret/web-ui/lib/util";
import { type JSX, useState } from "react";
import { Link } from "react-router";
import { Hold } from "../site/Hold.js";
import { chainName } from "./amount.js";
import { type AccountKey, type Agent, type DaySpending, type Overview, revokeKey } from "./api.js";
import { Card } from "./Card.js";
import { Checks } from "./Checks.js";
import { to } from "./Console.js";
import { BudgetTable, Limit } from "./Limits.js";
import { pretty, used } from "./money.js";
import { Payments } from "./Payments.js";
import { RulesPanel } from "./RulesPanel.js";
import { SpendingChart } from "./Spending.js";
import { ago } from "./when.js";

/** The owner's agents: a row each, and one agent's page. An agent is a managed key. */
const copy = account.agents;
const day = (iso: string) => iso.slice(0, 10);
const count = (n: number) => pretty(String(n));

function seen(agent: Agent, now: string): string {
  if (agent.lastCheckAt) return ago(agent.lastCheckAt, now);
  return agent.lastCheckDay ?? copy.never;
}

/** The budget to show in one line: the fullest daily limit, else the one most spent. */
function lead(agent: Agent) {
  return [...agent.budgets].sort(
    (a, b) =>
      (used(b.day, b.perDay) ?? -1) - (used(a.day, a.perDay) ?? -1) ||
      b.payments30d - a.payments30d,
  )[0];
}

export function AgentTable({
  keys,
  overview,
}: {
  keys: readonly AccountKey[];
  overview: Overview | null;
}): JSX.Element {
  const c = copy.columns;
  return (
    <table className="data">
      <thead>
        <tr>
          <th scope="col">{c.agent}</th>
          <th scope="col">{c.day}</th>
          <th scope="col" className="num">
            {c.checks}
          </th>
          <th scope="col" className="num">
            {c.blocked}
          </th>
          <th scope="col">{c.seen}</th>
        </tr>
      </thead>
      <tbody>
        {keys.map((k) => {
          const agent = overview?.agents.find((a) => a.keyId === k.id);
          const waiting =
            overview?.approvals.filter((a) => a.keyId === k.id && a.status === "pending").length ??
            0;
          const main = agent ? lead(agent) : undefined;
          return (
            <tr key={k.id} className="opens">
              <th scope="row">
                <Link to={to("agents", { agent: k.id })}>{k.label}</Link>
                {waiting > 0 ? (
                  <span className="badge">
                    {waiting} {account.nav.waiting}
                  </span>
                ) : null}
              </th>
              <td data-label={c.day}>
                {!agent ? null : main ? (
                  <span className="grid gap-1">
                    <Limit budget={main} window="day" />
                    <small>
                      {chainName(main.chain)}
                      {agent.budgets.length > 1
                        ? fill(copy.more, { count: String(agent.budgets.length - 1) })
                        : ""}
                    </small>
                  </span>
                ) : agent.rules.length === 0 ? (
                  copy.noLimits
                ) : (
                  copy.noSpending
                )}
              </td>
              <td data-label={c.checks} className="num">
                {agent ? count(agent.checks30d) : ""}
              </td>
              <td data-label={c.blocked} className="num">
                {!agent
                  ? ""
                  : agent.blocked30d === null
                    ? account.usage.uncounted
                    : count(agent.blocked30d)}
              </td>
              <td data-label={c.seen}>{agent && overview ? seen(agent, overview.now) : ""}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export const TABS = ["spending", "rules", "payments", "checks", "settings"] as const;
export type Tab = (typeof TABS)[number];

export function AgentPage({
  k,
  tab,
  keys,
  overview,
  spending,
  onRevoked,
}: {
  k: AccountKey;
  tab: Tab;
  keys: readonly AccountKey[];
  overview: Overview | null;
  spending: DaySpending[] | "failed" | null;
  onRevoked: () => void;
}): JSX.Element {
  const agent = overview?.agents.find((a) => a.keyId === k.id);
  const [busy, setBusy] = useState(false);
  const revoke = async () => {
    setBusy(true);
    if (await revokeKey(k.id)) onRevoked();
    setBusy(false);
  };
  const tabs = k.revokedAt ? TABS.filter((t) => t !== "rules") : TABS;
  return (
    <div className="stack">
      <p className="facts">
        <code>{k.prefix}</code>
        <span>
          {k.revokedAt
            ? fill(account.keys.revoked, { date: day(k.revokedAt) })
            : fill(account.keys.created, { date: day(k.createdAt) })}
        </span>
        {agent && overview ? (
          <span>
            {agent.lastCheckDay ? fill(copy.seen, { when: seen(agent, overview.now) }) : copy.never}
          </span>
        ) : null}
      </p>
      <nav className="tabs" aria-label={k.label}>
        {tabs.map((t) => (
          <Link
            key={t}
            to={to("agents", { agent: k.id, ...(t === "spending" ? {} : { tab: t }) })}
            aria-current={t === tab ? "page" : undefined}
            preventScrollReset
          >
            {copy.tabs[t]}
          </Link>
        ))}
      </nav>
      <div hidden={tab !== "spending"} className="stack">
        <Card id="agent-limits" title={copy.limits} flush>
          {agent ? (
            <BudgetTable agent={agent} />
          ) : overview ? (
            <p className="con-empty">{copy.unread}</p>
          ) : null}
        </Card>
        <Card id="agent-days" title={account.spending.title}>
          <SpendingChart spending={spending} keyId={k.id} />
        </Card>
      </div>
      {k.revokedAt ? null : (
        // Stays mounted, so rules typed but not saved survive a look at another tab.
        <div hidden={tab !== "rules"} className="stack">
          <p className="intro">{account.rules.body}</p>
          <RulesPanel keyId={k.id} />
        </div>
      )}
      <div hidden={tab !== "payments"}>
        <Card id="agent-payments" title={account.payments.title} flush>
          <Payments keyId={k.id} keys={keys} latest={overview?.latestPayment ?? null} />
        </Card>
      </div>
      {tab === "checks" ? <Checks keys={[k]} overview={overview} /> : null}
      <div hidden={tab !== "settings"}>
        <Card id="agent-revoke" title={copy.revokeTitle}>
          {k.revokedAt ? (
            <p>{fill(account.keys.revoked, { date: day(k.revokedAt) })}</p>
          ) : (
            <div className="grid gap-4">
              <p className="intro">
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
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
