import { account as copy } from "@baret/content";
import { T } from "@baret/web-ui/lib/type";
import { fill } from "@baret/web-ui/lib/util";
import { Pause, Play } from "lucide-react";
import { type JSX, type ReactNode, useCallback, useState } from "react";
import { useSearchParams } from "react-router";
import { HexField } from "../site/HexField.js";
import { Segments } from "../site/Segments.js";
import { AgentCards, AgentPage } from "./Agents.js";
import { ApprovalEmail } from "./ApprovalEmail.js";
import { Approvals } from "./Approvals.js";
import { chainName } from "./amount.js";
import type { Account, AccountKey } from "./api.js";
import { type Attention, attentionOf } from "./attention.js";
import { ConnectForm, type FreshKey, NewKey } from "./ConnectAgent.js";
import { hasUnknownAsset, pretty, totals } from "./money.js";
import { amountText, Payments, siteOf } from "./Payments.js";
import { coinName, SpendingChart, useSpending } from "./Spending.js";
import { type Live, useLive } from "./useLive.js";
import { timeOf } from "./when.js";

/**
 * The signed-in dashboard (TF.25): what the agents spent, what waits for the owner, each agent
 * with its limits, and every payment Baret allowed. The view and the open agent are in the
 * address, so the back button and a shared bookmark work.
 */
const VIEWS = ["overview", "agents", "payments", "approvals"] as const;
type View = (typeof VIEWS)[number];

/** What was allowed in the last 24 hours, on every view. */
function Top({ live, name, onSignOut }: { live: Live; name: string; onSignOut: () => void }) {
  const o = live.data;
  const spent = o ? totals(o.agents, "day") : [];
  return (
    <section className="night page-top account-top" aria-labelledby="account-title">
      <HexField clear="start" />
      <div className="wrap dash-top">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <h1 id="account-title" className={T.h3Large}>
            {copy.title}
          </h1>
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
            <p className={`${T.small} [overflow-wrap:anywhere]`}>{fill(copy.signedIn, { name })}</p>
            <button type="button" className="btn" onClick={onSignOut}>
              {copy.signOut}
            </button>
          </div>
        </div>
        <div className="dash-spent" aria-busy={o || live.failed ? undefined : true}>
          {!o ? (
            live.failed ? (
              <p className={T.h3Large}>{copy.top.unread}</p>
            ) : null
          ) : spent.length === 0 ? (
            <p className="dash-none">{copy.top.nothing}</p>
          ) : (
            <>
              <ul>
                {spent.map((t) => (
                  <li key={t.key}>
                    <span className="dash-number">{pretty(t.amount, 4)}</span>{" "}
                    <span className="ml-1 text-xl font-semibold">{coinName(t)}</span>
                  </li>
                ))}
              </ul>
              <p className={T.lead}>{copy.top.spent}</p>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className={T.small} role={live.failed ? "alert" : undefined}>
            {live.updatedAt
              ? fill(
                  live.failed
                    ? copy.live.failed
                    : live.paused
                      ? copy.live.paused
                      : copy.live.updated,
                  { time: timeOf(live.updatedAt) },
                )
              : live.failed
                ? copy.live.never
                : copy.loading}
          </p>
          <button type="button" className="text-link" onClick={() => live.setPaused(!live.paused)}>
            {live.paused ? (
              <Play aria-hidden="true" className="size-4" />
            ) : (
              <Pause aria-hidden="true" className="size-4" />
            )}
            {live.paused ? copy.live.resume : copy.live.pause}
          </button>
        </div>
        {o ? (
          <p className={`${T.small} max-w-[68ch]`}>
            {copy.top.note} {hasUnknownAsset(o.agents) ? copy.top.other : ""}
          </p>
        ) : null}
      </div>
    </section>
  );
}

function AttentionList({
  items,
  nameOf,
  onView,
  onAgent,
}: {
  items: readonly Attention[];
  nameOf: (id: string) => string;
  onView: (view: View) => void;
  onAgent: (id: string) => void;
}): JSX.Element {
  const c = copy.attention;
  if (items.length === 0) return <p className={T.body}>{c.none}</p>;
  const row = (a: Attention): { key: string; text: string; action: string; go: () => void } => {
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
        go: () => onView("approvals"),
      };
    }
    if (a.kind === "noEmail") {
      return {
        key: a.kind,
        text: c.noEmail,
        action: c.emailAction,
        go: () => onView("approvals"),
      };
    }
    const values = { agent: nameOf(a.keyId), chain: chainName(a.chain) };
    return {
      key: `${a.kind} ${a.keyId} ${a.chain}`,
      text:
        a.kind === "near"
          ? fill(c.near[a.window], { ...values, percent: String(a.percent) })
          : fill(c[a.kind], values),
      action: c.rulesAction,
      go: () => onAgent(a.keyId),
    };
  };
  return (
    <ul className="attention">
      {items.map((item) => {
        const r = row(item);
        return (
          <li key={r.key} data-urgent={item.kind === "approval" ? "" : undefined}>
            <p className="[overflow-wrap:anywhere]">{r.text}</p>
            <button
              type="button"
              className={item.kind === "approval" ? "btn btn-primary" : "btn"}
              onClick={r.go}
            >
              {r.action}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Block({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <section className="grid gap-5" aria-labelledby={id}>
      <h3 id={id} className={T.h3Large}>
        {title}
      </h3>
      {children}
    </section>
  );
}

export function Dashboard({
  account: { account, keys, maxKeys },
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
  const [params, setParams] = useSearchParams();
  const [fresh, setFresh] = useState<FreshKey | null>(null);
  const [filter, setFilter] = useState("");

  const view: View = VIEWS.find((v) => v === params.get("view")) ?? "overview";
  const opened: AccountKey | undefined =
    view === "agents" ? keys.find((k) => k.id === params.get("agent")) : undefined;
  const go = useCallback(
    (next: View, agent?: string) =>
      setParams(
        {
          ...(next === "overview" ? {} : { view: next }),
          ...(agent ? { agent } : {}),
        },
        { preventScrollReset: true },
      ),
    [setParams],
  );
  // The agent opened last stays mounted while another view is shown, so rules typed but not
  // saved survive a look at the payments.
  const [lastId, setLastId] = useState<string | null>(null);
  if (opened && opened.id !== lastId) setLastId(opened.id);
  const kept = opened ?? keys.find((k) => k.id === lastId);

  const nameOf = (id: string) => keys.find((k) => k.id === id)?.label ?? id;
  const liveKeys = keys.filter((k) => !k.revokedAt);
  const revoked = keys.filter((k) => k.revokedAt);
  const waiting = o?.approvals.filter((a) => a.status === "pending").length ?? 0;
  const changed = () => {
    reload();
    live.refresh();
  };
  const created = (key: FreshKey) => {
    setFresh(key);
    changed();
    go("agents");
  };
  const connect = <ConnectForm live={liveKeys.length} max={maxKeys} onCreated={created} />;

  return (
    <>
      <Top live={live} name={account.name} onSignOut={onSignOut} />
      <div className="wrap grid gap-8 py-10">
        <Segments
          label={copy.tabs.label}
          items={VIEWS.map((v) => ({
            value: v,
            label:
              v === "approvals" && waiting > 0
                ? fill(copy.tabs.approvalsWaiting, { count: String(waiting) })
                : copy.tabs[v],
          }))}
          value={view}
          onChange={(v) => go(v)}
        />
        <div className="views">
          <div hidden={view !== "overview"}>
            <h2 className="sr-only">{copy.tabs.overview}</h2>
            {keys.length === 0 ? (
              <div className="grid gap-8">
                <div className="grid gap-3">
                  <h3 className={T.h2}>{copy.start.title}</h3>
                  <p className={T.lead}>{copy.start.body}</p>
                </div>
                <ol className="steps">
                  {copy.start.steps.map((s, i) => (
                    <li key={s.title}>
                      <span aria-hidden="true" className={T.label}>
                        {i + 1}
                      </span>
                      <h4 className={T.h3}>{s.title}</h4>
                      <p className={T.body}>{s.body}</p>
                    </li>
                  ))}
                </ol>
                {connect}
              </div>
            ) : (
              <div className="grid gap-14">
                {o ? (
                  <Block id="attention-title" title={copy.attention.title}>
                    <AttentionList
                      items={attentionOf(o, keys, account.approvalEmail)}
                      nameOf={nameOf}
                      onView={go}
                      onAgent={(id) => go("agents", id)}
                    />
                  </Block>
                ) : null}
                <Block id="agents-title" title={copy.agents.title}>
                  {liveKeys.length === 0 ? (
                    <>
                      <p className={T.body}>{copy.agents.empty}</p>
                      {connect}
                    </>
                  ) : (
                    <AgentCards keys={liveKeys} overview={o} onOpen={(id) => go("agents", id)} />
                  )}
                </Block>
                <Block id="spending-title" title={copy.spending.title}>
                  <SpendingChart spending={spending} />
                </Block>
                <Block id="latest-title" title={copy.payments.latest}>
                  <Payments keyId={null} keys={keys} latest={latest} brief />
                  <div>
                    <button type="button" className="btn" onClick={() => go("payments")}>
                      {copy.payments.all}
                    </button>
                  </div>
                </Block>
              </div>
            )}
          </div>

          <div hidden={view !== "agents"}>
            <div hidden={opened !== undefined} className="grid gap-10">
              <h2 className={`${T.h3Large} !mb-0`}>{copy.agents.title}</h2>
              {fresh ? (
                <NewKey
                  fresh={fresh}
                  agent={o?.agents.find((a) => a.keyId === fresh.row.id)}
                  paused={live.paused}
                  onRules={() => go("agents", fresh.row.id)}
                  onClose={() => setFresh(null)}
                />
              ) : null}
              {liveKeys.length === 0 ? (
                <p className={T.body}>{copy.agents.empty}</p>
              ) : (
                <AgentCards keys={liveKeys} overview={o} onOpen={(id) => go("agents", id)} />
              )}
              {keys.length === 0 ? null : connect}
              {revoked.length > 0 ? (
                <Block id="revoked-title" title={copy.agents.revoked}>
                  <ul className="flex flex-wrap gap-x-6">
                    {revoked.map((k) => (
                      <li key={k.id}>
                        <button
                          type="button"
                          className="text-link"
                          onClick={() => go("agents", k.id)}
                        >
                          {k.label}
                        </button>
                      </li>
                    ))}
                  </ul>
                </Block>
              ) : null}
            </div>
            {kept ? (
              <div hidden={opened === undefined}>
                <AgentPage
                  key={kept.id}
                  k={kept}
                  keys={keys}
                  overview={o}
                  spending={spending}
                  onBack={() => go("agents")}
                  onRevoked={changed}
                />
              </div>
            ) : null}
          </div>

          <section
            hidden={view !== "payments"}
            className="grid gap-6"
            aria-labelledby="payments-title"
          >
            <div className="grid gap-2">
              <h2 id="payments-title" className={`${T.h3Large} !mb-0`}>
                {copy.payments.title}
              </h2>
              <p className={`${T.body} max-w-[68ch]`}>{copy.payments.body}</p>
            </div>
            {keys.length > 1 ? (
              <label className="field max-w-sm">
                {copy.payments.agent}
                <select value={filter} onChange={(e) => setFilter(e.target.value)}>
                  <option value="">{copy.payments.everyAgent}</option>
                  {keys.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <Payments key={filter} keyId={filter || null} keys={keys} latest={latest} />
          </section>

          <div hidden={view !== "approvals"} className="grid gap-12">
            <h2 className={`${T.h3Large} !mb-0`}>{copy.approvals.title}</h2>
            {o ? (
              <Approvals approvals={o.approvals} keys={keys} onDone={live.refresh} />
            ) : live.failed ? (
              <p className={T.body} role="alert">
                {copy.approvals.unread}
              </p>
            ) : null}
            <ApprovalEmail current={account.approvalEmail} reload={reload} />
          </div>
        </div>
        <p className={T.small}>{copy.notice}</p>
      </div>
    </>
  );
}
