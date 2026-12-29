import { account } from "@baret/content";
import { T } from "@baret/web-ui/lib/type";
import { fill } from "@baret/web-ui/lib/util";
import type { JSX } from "react";
import { assetAmount, chainName } from "./amount.js";
import type { Budget } from "./api.js";
import { coinOf, pretty, used } from "./money.js";

/**
 * What an agent spent in one asset beside its limits, a bar per window. The bar is orange, not
 * green or red: those are verdicts. The numbers always stand beside it as text.
 */
const copy = account.budget;

export function BudgetMeters({
  budget: b,
  detailed = false,
}: {
  budget: Budget;
  /** Every window, and the limits for one payment. */
  detailed?: boolean;
}): JSX.Element {
  const known = coinOf(b.chain, b.asset) !== null;
  const show = (units: string) => {
    const a = assetAmount(b.chain, b.asset, units);
    return { amount: known ? pretty(a.amount) : a.amount, asset: a.asset };
  };
  const windows = [
    { key: "hour" as const, spent: b.hour, limit: b.perHour },
    { key: "day" as const, spent: b.day, limit: b.perDay },
    { key: "days30" as const, spent: b.days30, limit: null },
  ].filter((w) => detailed || w.key === "day" || (w.key === "hour" && w.limit !== null));
  return (
    <div className="grid gap-3">
      <p className="font-semibold">
        {show("0").asset} <span className={T.small}>{chainName(b.chain)}</span>
      </p>
      <dl className="budget">
        {windows.map((w) => {
          const percent = used(w.spent, w.limit);
          const spent = show(w.spent);
          return (
            <div key={w.key}>
              <dt className={T.label}>{copy[w.key]}</dt>
              <dd className="tabular-nums">
                {w.key === "days30"
                  ? `${spent.amount} ${spent.asset}`
                  : fill(w.limit === null ? copy.noLimit : copy.of, {
                      spent: spent.amount,
                      asset: spent.asset,
                      limit: w.limit === null ? "" : show(w.limit).amount,
                    })}
              </dd>
              {percent === null ? null : (
                <dd className="meter" aria-hidden="true">
                  <span style={{ width: `${Math.min(100, percent)}%` }} />
                </dd>
              )}
            </div>
          );
        })}
      </dl>
      {detailed && (b.perTx !== null || b.approveAbove !== null) ? (
        <p className={T.small}>
          {[
            b.perTx === null ? "" : fill(copy.perTx, show(b.perTx)),
            b.approveAbove === null ? "" : fill(copy.approveAbove, show(b.approveAbove)),
          ]
            .filter(Boolean)
            .join(" ")}
        </p>
      ) : null}
    </div>
  );
}
