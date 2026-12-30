import { account as copy } from "@baret/content";
import { fill } from "@baret/web-ui/lib/util";
import { type JSX, type ReactNode, useCallback, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { AgentPage, AgentTable, TABS } from "./Agents.js";
import { ApprovalEmail } from "./ApprovalEmail.js";
import { Approvals } from "./Approvals.js";
import { chainName } from "./amount.js";
import type { Account, AccountKey, DaySpending, Overview } from "./api.js";
import { type Attention, attentionOf } from "./attention.js";
import { type Bar, Spark } from "./Bars.js";
import { Card, Empty } from "./Card.js";
import { Checks } from "./Checks.js";
import { AcceptTerms, ConnectForm, type FreshKey, NewKey } from "./ConnectAgent.js";
import { Console, to, VIEWS, type View } from "./Console.js";
import { NearestLimits } from "./Limits.js";
import { byDay, hasUnknownAsset, pretty, totals } from "./money.js";
import { amountText, Payments, siteOf } from "./Payments.js";
import { PlanCard, nameOf as planLabel } from "./PlanCard.js";
import { coinName, SpendingChart, useSpending } from "./Spending.js";
import { useLive } from "./useLive.js";

/**
 * The signed-in dashboard (TF.25), in the frame of Console.tsx. The view, the open agent and
 * its tab are in the address, so the back button and a bookmark work.
 */
const count = (n: number) => pretty(String(n));
const sum = (all: readonly number[]) => all.reduce((a, b) => a + b, 0);

function Tile({
  label,
  value,
  unit,
  note,
  days,
  go,
}: {
  label: string;
  value: string;
  unit?: string;
  note: string;
  days?: readonly Bar[] | undefined;
  go: { search: string };
}): JSX.Element {
  return (
    <li className="tile">
      <Link to={go}>{label}</Link>
      <p className="tile-value">
        {value} {unit ? <small>{unit}</small> : null}
      </p>
      <p className="tile-note">{note}</p>
      {days ? <Spark data={days} /> : null}
    </li>
  );
}

function Tiles({
  overview: o,
  spending,
  live,
  max,
}: {
  overview: Overview;
  spending: DaySpending[] | "failed" | null;
  /** How many agents the owner has connected. */
  live: number;
  max: number;
}): JSX.Element {
  const c = copy.tiles;
  const [first, ...others] = totals(o.agents, "day");
  const days = Array.isArray(spending)
    ? byDay(spending, Date.now(), 30).find((s) => !first || s.coin.key === first.key)?.days
    : undefined;
  const blocked = o.agents.flatMap((a) => (a.blocked30d === null ? [] : [a.blocked30d]));
  return (
    <ul className="tiles">
      <Tile
        label={c.spent}
        value={first ? pretty(first.amount, 4) : "0"}
        {...(first ? { unit: coinName(first) } : {})}
        note={
          others.length > 0
            ? fill(c.also, {
                rest: others.map((t) => `${pretty(t.amount, 4)} ${coinName(t)}`).join(", "),
              })
            : c.spentNote
        }
        days={days}
        go={to("payments")}
      />
      <Tile
        label={c.checks}
        value={count(sum(o.agents.map((a) => a.checksToday)))}
        note={fill(c.checksNote, { count: count(sum(o.agents.map((a) => a.checksMonth))) })}
        go={to("checks")}
      />
      <Tile
        label={c.blocked}
        value={blocked.length === 0 ? copy.usage.uncounted : count(sum(blocked))}
        note={fill(c.blockedNote, { count: count(sum(o.agents.map((a) => a.checks30d))) })}
        go={to("checks")}
      />
      <Tile
        label={c.agents}
        value={count(live)}
        note={fill(c.agentsNote, { max: count(max) })}
        go={to("agents")}
      />
    </ul>
  );
}

function AttentionList({
  items,
  nameOf,
}: {
  items: readonly Attention[];
  nameOf: (id: string) => string;
}): JSX.Element {
  const c = copy.attention;
  const row = (a: Attention): { key: string; text: string; action: string; go: string } => {
    if (a.kind === "approval") {
      const t = a.approval.terms;
      const [amount = "", ...asset] = amountText(t.chain, t.asset, t.amount).split(" ");
      return {
        key: a.approval.id,
        text: fill(c.approval, {
          agent: nameOf(a.approval.keyId),
          amount,
          asset: asset.join(" "),
          site: siteOf(t.origin),
        }),
        action: c.approvalAction,
        go: to("approvals").search,
      };
    }
    if (a.kind === "noEmail") {
      return { key: a.kind, text: c.noEmail, action: c.emailAction, go: to("settings").search };
    }
    const values = { agent: nameOf(a.keyId), chain: chainName(a.chain) };
    return {
      key: `${a.kind} ${a.keyId} ${a.chain}`,
      text:
        a.kind === "near"
          ? fill(c.near[a.window], { ...values, percent: String(a.percent) })
          : fill(c[a.kind], values),
      action: c.rulesAction,
      go: to("agents", { agent: a.keyId, tab: "rules" }).search,
    };
  };
  return (
    <ul className="attention">
      {items.map((item) => {
        const r = row(item);
        const urgent = item.kind === "approval";
        return (
          <li key={r.key} data-urgent={urgent ? "" : undefined}>
            <p>{r.text}</p>
            <Link to={{ search: r.go }} className={urgent ? "btn btn-primary" : "btn"}>
              {r.action}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

const More = ({ view, children }: { view: View; children: ReactNode }) => (
  <Link to={to(view)} className="more">
    {children}
  </Link>
);

export function Dashboard({
  account: { account, keys, maxKeys, plan, billing, terms },
  reload,
  onSignOut,
}: {
  account: Account;
  /** Reads the account (its keys, its approval address) again. */
  reload: () => void;
  onSignOut: () => void;
}): JSX.Element {
  const live = useLive(reload);
  const o = live.data;
  const latest = o?.latestPayment ?? null;
  const spending = useSpending(latest);
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [fresh, setFresh] = useState<FreshKey | null>(null);
  const [filter, setFilter] = useState("");

  const asked: View = VIEWS.find((v) => v === params.get("view")) ?? "overview";
  // Nothing to look at yet: the first page is the way to the first agent.
  const view: View = asked === "overview" && keys.length === 0 ? "connect" : asked;
  const opened: AccountKey | undefined =
    view === "agents" ? keys.find((k) => k.id === params.get("agent")) : undefined;
  const tab = TABS.find((t) => t === params.get("tab")) ?? "spending";
  // The agent opened last stays mounted while another view is shown, so rules typed but not
  // saved survive a look at the payments.
  const [lastId, setLastId] = useState<string | null>(null);
  if (opened && opened.id !== lastId) setLastId(opened.id);
  const kept = opened ?? keys.find((k) => k.id === lastId);

  const nameOf = useCallback((id: string) => keys.find((k) => k.id === id)?.label ?? id, [keys]);
  const liveKeys = keys.filter((k) => !k.revokedAt);
  const revoked = keys.filter((k) => k.revokedAt);
  const waiting = o?.approvals.filter((a) => a.status === "pending").length ?? 0;
  const items = o ? attentionOf(o, keys, account.approvalEmail) : [];
  const changed = () => {
    reload();
    live.refresh();
  };
  const created = (key: FreshKey) => {
    setFresh(key);
    changed();
    void navigate(to("connect"));
  };

  return (
    <Console
      view={view}
      title={opened ? opened.label : copy.views[view]}
      crumb={
        opened || (view === "connect" && keys.length > 0)
          ? { label: copy.views.agents, view: "agents" }
          : undefined
      }
      name={account.name}
      waiting={waiting}
      plan={
        o ? fill(copy.nav.month, { count: count(sum(o.agents.map((a) => a.checksMonth))) }) : null
      }
      planName={planLabel(plan?.name ?? "free")}
      live={live}
      onSignOut={onSignOut}
    >
      <div hidden={view !== "overview"} className="stack">
        {o ? (
          <>
            {items.length > 0 ? (
              <Card id="attention-title" title={copy.attention.title} flush>
                <AttentionList items={items} nameOf={nameOf} />
              </Card>
            ) : null}
            <Tiles overview={o} spending={spending} live={liveKeys.length} max={maxKeys} />
          </>
        ) : live.failed ? (
          <Empty>{copy.top.unread}</Empty>
        ) : (
          <div className="tiles-wait" aria-busy="true" />
        )}
        <div className="con-split">
          <Card id="spending-title" title={copy.spending.title} note={copy.top.note}>
            <SpendingChart spending={spending} />
          </Card>
          <Card id="limits-title" title={copy.budget.nearest} flush>
            {o ? <NearestLimits agents={o.agents} nameOf={nameOf} /> : null}
          </Card>
        </div>
        <Card
          id="agents-title"
          title={copy.agents.title}
          action={<More view="agents">{copy.agents.all}</More>}
          flush
        >
          {liveKeys.length === 0 ? (
            <Empty>{copy.agents.empty}</Empty>
          ) : (
            <AgentTable keys={liveKeys} overview={o} />
          )}
        </Card>
        <Card
          id="latest-title"
          title={copy.payments.latest}
          action={<More view="payments">{copy.payments.all}</More>}
          flush
        >
          <Payments keyId={null} keys={keys} latest={latest} brief />
        </Card>
      </div>

      <div hidden={view !== "agents" || opened !== undefined} className="stack">
        <Card
          id="live-agents"
          title={fill(copy.agents.live, { count: count(liveKeys.length), max: count(maxKeys) })}
          flush
        >
          {liveKeys.length === 0 ? (
            <Empty>{copy.agents.empty}</Empty>
          ) : (
            <AgentTable keys={liveKeys} overview={o} />
          )}
        </Card>
        {revoked.length > 0 ? (
          <Card id="revoked-title" title={copy.agents.revoked} flush>
            <AgentTable keys={revoked} overview={o} />
          </Card>
        ) : null}
      </div>
      {kept ? (
        <div hidden={opened === undefined}>
          <AgentPage
            key={kept.id}
            k={kept}
            tab={tab}
            keys={keys}
            overview={o}
            spending={spending}
            onRevoked={changed}
          />
        </div>
      ) : null}

      <div hidden={view !== "payments"} className="stack">
        <Card
          id="payments-title"
          title={copy.payments.list}
          note={`${copy.payments.body} ${copy.top.note}${
            o && hasUnknownAsset(o.agents) ? ` ${copy.top.other}` : ""
          }`}
          action={
            keys.length > 1 ? (
              <select
                className="pick"
                aria-label={copy.payments.agent}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value="">{copy.payments.everyAgent}</option>
                {keys.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </select>
            ) : null
          }
          flush
        >
          <Payments key={filter} keyId={filter || null} keys={keys} latest={latest} />
        </Card>
      </div>

      <div hidden={view !== "approvals"} className="stack">
        {o ? (
          <Approvals approvals={o.approvals} keys={keys} onDone={live.refresh} />
        ) : live.failed ? (
          <p className="con-empty" role="alert">
            {copy.approvals.unread}
          </p>
        ) : null}
      </div>

      {view === "checks" ? <Checks keys={liveKeys} plan={plan} overview={o} /> : null}

      <div hidden={view !== "settings"} className="stack">
        <Card id="profile-title" title={copy.settings.profile}>
          <dl className="pairs">
            <dt>{copy.settings.name}</dt>
            <dd>{account.name}</dd>
            <dt>{copy.settings.since}</dt>
            <dd>{account.createdAt.slice(0, 10)}</dd>
          </dl>
        </Card>
        <PlanCard
          plan={plan}
          billing={billing}
          acceptedTerms={!terms || terms.acceptedAt !== null}
          reload={reload}
        />
        <ApprovalEmail current={account.approvalEmail} reload={reload} />
      </div>

      {view === "connect" ? (
        <div className="stack narrow">
          {fresh ? (
            <NewKey
              fresh={fresh}
              agent={o?.agents.find((a) => a.keyId === fresh.row.id)}
              paused={live.paused}
              rules={to("agents", { agent: fresh.row.id, tab: "rules" })}
              onClose={() => {
                setFresh(null);
                void navigate(to("agents"));
              }}
            />
          ) : (
            <>
              {terms && terms.acceptedAt === null ? (
                <AcceptTerms version={terms.version} again={keys.length > 0} onDone={reload} />
              ) : (
                <ConnectForm live={liveKeys.length} max={maxKeys} onCreated={created} />
              )}
              <ol className="steps">
                {copy.start.steps.map((s, i) => (
                  <li key={s.title}>
                    <span aria-hidden="true">{i + 1}</span>
                    <h2>{s.title}</h2>
                    <p>{s.body}</p>
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      ) : null}
    </Console>
  );
}
