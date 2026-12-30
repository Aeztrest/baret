import { account } from "@baret/content";
import { fill } from "@baret/web-ui/lib/util";
import { type JSX, useEffect, useState } from "react";
import { chainName } from "./amount.js";
import { type AccountKey, type KeyUsage, keyUsage, type Overview } from "./api.js";
import { type Bar, Bars } from "./Bars.js";
import { Card, Empty } from "./Card.js";

/** How often the agents asked Baret, and how that stands against the plan. Counts, never checks. */
const copy = account.usage;
const DAYS = 30;
/** The Free plan's monthly limit for a key (packages/store PLANS); other plans show no share. */
export const FREE_LIMIT = 10_000;
const DAY_MS = 86_400_000;
const number = new Intl.NumberFormat("en-US");

/** Every day of the window, the ones without a check included: a gap is a zero, not a hole. */
export function daily(usage: KeyUsage["usage"], now: number): Bar[] {
  const byDay = new Map<string, number>();
  for (const u of usage) {
    const day = u.day.slice(0, 10);
    byDay.set(day, (byDay.get(day) ?? 0) + u.checks);
  }
  return Array.from({ length: DAYS }, (_, i) => {
    const label = new Date(now - (DAYS - 1 - i) * DAY_MS).toISOString().slice(0, 10);
    return { label, value: byDay.get(label) ?? 0 };
  });
}

export function Checks({
  keys,
  overview,
}: {
  keys: readonly AccountKey[];
  overview: Overview | null;
}): JSX.Element {
  const [usage, setUsage] = useState<KeyUsage[] | "failed" | null>(null);
  const ids = keys.map((k) => k.id).join(" ");
  useEffect(() => {
    if (ids === "") return;
    const aborter = new AbortController();
    void Promise.all(ids.split(" ").map((id) => keyUsage(id, DAYS, aborter.signal))).then((all) => {
      if (aborter.signal.aborted) return;
      // One agent that could not be read would make every sum too low.
      const read = all.filter((u) => u !== null);
      setUsage(read.length === all.length ? read : "failed");
    });
    return () => aborter.abort();
  }, [ids]);

  if (ids === "") return <Empty>{copy.none}</Empty>;
  if (usage === null) return <div className="min-h-60" aria-busy="true" />;
  if (usage === "failed") {
    return (
      <p className="con-empty" role="alert">
        {copy.failed}
      </p>
    );
  }
  const rows = usage.flatMap((u) => u.usage);
  const byChain = new Map<string, number>();
  for (const u of rows) byChain.set(u.chain, (byChain.get(u.chain) ?? 0) + u.checks);
  const chains = [...byChain].sort((a, b) => b[1] - a[1]);
  const total = chains.reduce((sum, [, n]) => sum + n, 0);
  const resets = usage[0]?.resetsAt.slice(0, 10) ?? "";

  return (
    <div className="stack">
      <Card id="checks-days" title={copy.title}>
        <Bars
          data={daily(rows, Date.now())}
          title={fill(copy.total, { count: number.format(total) })}
          unit={copy.unit}
          format={(v) => number.format(v)}
          whole
        />
      </Card>
      <Card id="checks-agents" title={copy.month} note={fill(copy.resets, { date: resets })} flush>
        <table className="data">
          <thead>
            <tr>
              <th scope="col">{copy.columns.agent}</th>
              <th scope="col">{copy.columns.used}</th>
              <th scope="col" className="num">
                {copy.columns.cautions}
              </th>
              <th scope="col" className="num">
                {copy.columns.blocked}
              </th>
            </tr>
          </thead>
          <tbody>
            {keys.map((k, i) => {
              const agent = overview?.agents.find((a) => a.keyId === k.id);
              const used = usage[i]?.usedThisMonth ?? 0;
              return (
                <tr key={k.id}>
                  <th scope="row">{k.label}</th>
                  <td data-label={copy.columns.used}>
                    {k.plan === "free" ? (
                      <span className="limit">
                        <span>
                          {fill(copy.of, {
                            used: number.format(used),
                            limit: number.format(FREE_LIMIT),
                          })}
                        </span>
                        <span className="meter" aria-hidden="true">
                          <span style={{ width: `${Math.min(100, (used / FREE_LIMIT) * 100)}%` }} />
                        </span>
                      </span>
                    ) : (
                      number.format(used)
                    )}
                  </td>
                  <td data-label={copy.columns.cautions} className="num">
                    {agent?.cautions30d == null ? copy.uncounted : number.format(agent.cautions30d)}
                  </td>
                  <td data-label={copy.columns.blocked} className="num">
                    {agent?.blocked30d == null ? copy.uncounted : number.format(agent.blocked30d)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      <Card id="checks-chains" title={copy.byChain} flush>
        {chains.length === 0 ? (
          <Empty>{copy.none}</Empty>
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th scope="col">{copy.columns.chain}</th>
                <th scope="col" className="num">
                  {copy.columns.checks}
                </th>
              </tr>
            </thead>
            <tbody>
              {chains.map(([chain, checks]) => (
                <tr key={chain}>
                  <th scope="row">{chainName(chain)}</th>
                  <td data-label={copy.columns.checks} className="num">
                    {number.format(checks)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
