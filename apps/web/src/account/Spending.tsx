import { account } from "@baret/content";
import { fill } from "@baret/web-ui/lib/util";
import { type JSX, useEffect, useState } from "react";
import { type DaySpending, loadSpending } from "./api.js";
import { Bars } from "./Bars.js";
import { Empty } from "./Card.js";
import { byDay, type Coin, pretty } from "./money.js";

/** Spending by UTC day, one coin at a time: two coins share no scale. */
const copy = account.spending;
const RANGES = [7, 30, 90] as const;
export const coinName = (c: Coin): string =>
  c.testnet ? fill(account.top.onTestnets, { symbol: c.symbol }) : c.symbol;

/** The widest range once; the shorter ones are cut from it. */
export function useSpending(latest: string | null): DaySpending[] | "failed" | null {
  const [spending, setSpending] = useState<DaySpending[] | "failed" | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new `latest` is the reason to read again.
  useEffect(() => {
    const aborter = new AbortController();
    void loadSpending(90, aborter.signal).then((s) => {
      if (!aborter.signal.aborted) setSpending(s ?? "failed");
    });
    return () => aborter.abort();
  }, [latest]);
  return spending;
}

export function SpendingChart({
  spending,
  keyId = null,
}: {
  spending: DaySpending[] | "failed" | null;
  keyId?: string | null;
}): JSX.Element {
  const [picked, setPicked] = useState<string | null>(null);
  const [range, setRange] = useState<number>(30);
  if (spending === null) return <div className="min-h-60" aria-busy="true" />;
  if (spending === "failed") {
    return (
      <p className="con-empty" role="alert">
        {copy.failed}
      </p>
    );
  }
  const own = keyId ? spending.filter((s) => s.keyId === keyId) : spending;
  const series = byDay(own, Date.now(), range);
  const shown = series.find((s) => s.coin.key === picked) ?? series[0];
  if (!shown) return <Empty>{copy.none}</Empty>;
  const sum = shown.days.reduce((total, d) => total + d.value, 0);
  const show = (v: number) => pretty(v.toFixed(6), 4);
  return (
    <Bars
      data={shown.days}
      title={fill(copy.total, { amount: show(sum), asset: coinName(shown.coin) })}
      unit={coinName(shown.coin)}
      format={show}
      controls={
        <>
          {series.length > 1 ? (
            <select
              className="pick"
              aria-label={copy.asset}
              value={shown.coin.key}
              onChange={(e) => setPicked(e.target.value)}
            >
              {series.map((s) => (
                <option key={s.coin.key} value={s.coin.key}>
                  {coinName(s.coin)}
                </option>
              ))}
            </select>
          ) : null}
          <select
            className="pick"
            aria-label={copy.range}
            value={range}
            onChange={(e) => setRange(Number(e.target.value))}
          >
            {RANGES.map((r) => (
              <option key={r} value={r}>
                {fill(copy.days, { days: String(r) })}
              </option>
            ))}
          </select>
        </>
      }
    />
  );
}
