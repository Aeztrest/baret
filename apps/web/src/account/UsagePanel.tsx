import { account } from "@baret/content";
import { T } from "@baret/web-ui/lib/type";
import { fill } from "@baret/web-ui/lib/util";
import { type JSX, useEffect, useState } from "react";
import ActivityRibbon from "../reactbits/ActivityRibbon.js";
import SloshGauge from "../reactbits/SloshGauge.js";
import { chainName } from "./amount.js";
import { type AccountKey, type KeyUsage, keyUsage } from "./api.js";

/** One key's checks: this month against the plan, a line over the days, and a table per chain. */
const copy = account.usage;
const DAYS = 30;
/** The Free plan's monthly limit (packages/store PLANS); other plans show no remainder. */
const FREE_LIMIT = 10_000;
const DAY_MS = 86_400_000;
const number = new Intl.NumberFormat("en-US");

/** Every day of the window, the ones without a check included: a gap is a zero, not a hole. */
export function daily(usage: KeyUsage["usage"], now: number): { day: string; checks: number }[] {
  const byDay = new Map<string, number>();
  for (const u of usage) {
    const day = u.day.slice(0, 10);
    byDay.set(day, (byDay.get(day) ?? 0) + u.checks);
  }
  return Array.from({ length: DAYS }, (_, i) => {
    const day = new Date(now - (DAYS - 1 - i) * DAY_MS).toISOString().slice(0, 10);
    return { day, checks: byDay.get(day) ?? 0 };
  });
}

export function UsagePanel({ k }: { k: AccountKey }): JSX.Element | null {
  const [usage, setUsage] = useState<KeyUsage | "failed" | null>(null);
  useEffect(() => {
    const aborter = new AbortController();
    void keyUsage(k.id, DAYS, aborter.signal).then((u) => {
      if (!aborter.signal.aborted) setUsage(u ?? "failed");
    });
    return () => aborter.abort();
  }, [k.id]);

  if (usage === null) return <div className="min-h-60" aria-busy="true" />;
  if (usage === "failed") {
    return (
      <p className={T.body} role="alert">
        {copy.failed}
      </p>
    );
  }
  const days = daily(usage.usage, Date.now());
  const byChain = new Map<string, number>();
  for (const u of usage.usage) byChain.set(u.chain, (byChain.get(u.chain) ?? 0) + u.checks);
  const chains = [...byChain].sort((a, b) => b[1] - a[1]);

  return (
    <div className="grid grid-cols-1 gap-6">
      <div className="usage-top panel">
        {k.plan === "free" ? (
          <SloshGauge
            value={Math.min(100, (usage.usedThisMonth / FREE_LIMIT) * 100)}
            interactive={false}
            ariaLabel={copy.gauge}
            liquidColor="#ff5a0f"
            glassColor="#1a1b1f"
            width={120}
            height={160}
            radius={20}
            ticks={4}
          />
        ) : null}
        <div>
          <p className={T.label}>{copy.month}</p>
          <p className={`${T.stat} mt-1`}>{number.format(usage.usedThisMonth)}</p>
          <p className={`${T.small} mt-2`}>
            {k.plan === "free"
              ? `${fill(copy.left, {
                  left: number.format(Math.max(FREE_LIMIT - usage.usedThisMonth, 0)),
                  limit: number.format(FREE_LIMIT),
                })}. `
              : ""}
            {fill(copy.resets, { date: usage.resetsAt.slice(0, 10) })}.
          </p>
        </div>
      </div>
      {chains.length === 0 ? (
        <p className={T.body}>{copy.none}</p>
      ) : (
        <>
          <ActivityRibbon
            data={days.map((d) => ({ label: d.day, value: d.checks }))}
            label={copy.title}
            unit={copy.unit}
            defaultIndex={DAYS - 1}
            formatValue={(v) => number.format(v)}
            color="#ff5a0f"
            showDelta={false}
            width={1180}
            className="ribbon"
          />
          <table className="ruled !mb-0">
            <caption className="sr-only">{copy.byChain}</caption>
            <thead>
              <tr>
                <th scope="col">{copy.columns.chain}</th>
                <th scope="col">{copy.columns.checks}</th>
              </tr>
            </thead>
            <tbody>
              {chains.map(([chain, checks]) => (
                <tr key={chain}>
                  <th scope="row">{chainName(chain)}</th>
                  <td className="tabular-nums">{number.format(checks)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
