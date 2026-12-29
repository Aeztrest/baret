import { account } from "@baret/content";
import { T } from "@baret/web-ui/lib/type";
import { fill } from "@baret/web-ui/lib/util";
import { type JSX, useEffect, useState } from "react";
import ActivityRibbon from "../reactbits/ActivityRibbon.js";
import { type DaySpending, loadSpending } from "./api.js";
import { byDay, type Coin, pretty, SPENDING_DAYS } from "./money.js";

/** Spending by UTC day over 30 days, one coin at a time: two coins share no scale. */
const copy = account.spending;
export const coinName = (c: Coin): string =>
  c.testnet ? fill(account.top.onTestnets, { symbol: c.symbol }) : c.symbol;

export function useSpending(latest: string | null): DaySpending[] | "failed" | null {
  const [spending, setSpending] = useState<DaySpending[] | "failed" | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new `latest` is the reason to read again.
  useEffect(() => {
    const aborter = new AbortController();
    void loadSpending(SPENDING_DAYS, aborter.signal).then((s) => {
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
  if (spending === null) return <div className="min-h-60" aria-busy="true" />;
  if (spending === "failed") {
    return (
      <p className={T.body} role="alert">
        {copy.failed}
      </p>
    );
  }
  const series = byDay(keyId ? spending.filter((s) => s.keyId === keyId) : spending, Date.now());
  const shown = series.find((s) => s.coin.key === picked) ?? series[0];
  if (!shown) return <p className={T.body}>{copy.none}</p>;
  return (
    <div className="grid grid-cols-1 gap-4">
      {series.length > 1 ? (
        <label className="field max-w-xs">
          {copy.asset}
          <select value={shown.coin.key} onChange={(e) => setPicked(e.target.value)}>
            {series.map((s) => (
              <option key={s.coin.key} value={s.coin.key}>
                {coinName(s.coin)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <ActivityRibbon
        key={shown.coin.key}
        data={shown.days}
        label={copy.ribbon}
        unit={coinName(shown.coin)}
        defaultIndex={SPENDING_DAYS - 1}
        formatValue={(v) => pretty(v.toFixed(6), 4)}
        color="#ff5a0f"
        showDelta={false}
        width={1180}
        className="ribbon"
      />
    </div>
  );
}
