import { account } from "@baret/content";
import { fill } from "@baret/web-ui/lib/util";
import type { JSX } from "react";
import { Link } from "react-router";
import { assetAmount, chainName } from "./amount.js";
import type { Agent, Budget } from "./api.js";
import { Empty } from "./Card.js";
import { to } from "./Console.js";
import { coinOf, pretty, used } from "./money.js";

/**
 * What was spent beside a limit. The bar is orange, not green or red: those are verdicts. The
 * numbers always stand beside it as text.
 */
const copy = account.budget;

const show = (b: Budget, units: string) => {
  const a = assetAmount(b.chain, b.asset, units);
  return {
    amount: coinOf(b.chain, b.asset) ? pretty(a.amount) : a.amount,
    asset: a.asset,
  };
};

export function Limit({ budget: b, window }: { budget: Budget; window: "hour" | "day" }) {
  const spent = b[window];
  const limit = window === "hour" ? b.perHour : b.perDay;
  const percent = used(spent, limit);
  const s = show(b, spent);
  return (
    <span className="limit">
      <span>
        {fill(limit === null ? copy.noLimit : copy.of, {
          spent: s.amount,
          asset: s.asset,
          limit: limit === null ? "" : show(b, limit).amount,
        })}
      </span>
      {percent === null ? null : (
        <span className="meter" aria-hidden="true">
          <span style={{ width: `${Math.min(100, percent)}%` }} />
        </span>
      )}
    </span>
  );
}

/** The limits closest to being reached, of every agent. */
export function NearestLimits({
  agents,
  nameOf,
}: {
  agents: readonly Agent[];
  nameOf: (id: string) => string;
}): JSX.Element {
  const rows = agents
    .flatMap((a) =>
      a.budgets.flatMap((budget) =>
        (["hour", "day"] as const).flatMap((window) => {
          const percent = used(budget[window], window === "hour" ? budget.perHour : budget.perDay);
          return percent === null ? [] : [{ keyId: a.keyId, budget, window, percent }];
        }),
      ),
    )
    .sort((x, y) => y.percent - x.percent)
    .slice(0, 5);
  if (rows.length === 0) return <Empty>{copy.none}</Empty>;
  return (
    <ul className="nearest">
      {rows.map((r) => (
        <li key={`${r.keyId} ${r.budget.chain} ${r.budget.asset} ${r.window}`}>
          <p>
            <Link to={to("agents", { agent: r.keyId, tab: "rules" })}>{nameOf(r.keyId)}</Link>
            <span>
              {copy[r.window]}, {chainName(r.budget.chain)}
            </span>
          </p>
          <Limit budget={r.budget} window={r.window} />
        </li>
      ))}
    </ul>
  );
}

/** One agent's budgets, every window and every limit. */
export function BudgetTable({ agent }: { agent: Agent }): JSX.Element {
  if (agent.budgets.length === 0) {
    return (
      <Empty>
        {agent.rules.length === 0 ? account.agents.noLimits : account.agents.noSpending}
      </Empty>
    );
  }
  const c = copy.columns;
  const amount = (b: Budget, units: string | null) =>
    units === null ? copy.unset : `${show(b, units).amount} ${show(b, units).asset}`;
  return (
    <table className="data">
      <thead>
        <tr>
          <th scope="col">{c.network}</th>
          <th scope="col">{copy.hour}</th>
          <th scope="col">{copy.day}</th>
          <th scope="col" className="num">
            {copy.days30}
          </th>
          <th scope="col" className="num">
            {c.perTx}
          </th>
          <th scope="col" className="num">
            {c.approveAbove}
          </th>
        </tr>
      </thead>
      <tbody>
        {agent.budgets.map((b) => (
          <tr key={`${b.chain} ${b.asset}`}>
            <th scope="row">{chainName(b.chain)}</th>
            <td data-label={copy.hour}>
              <Limit budget={b} window="hour" />
            </td>
            <td data-label={copy.day}>
              <Limit budget={b} window="day" />
            </td>
            <td data-label={copy.days30} className="num">
              {amount(b, b.days30)}
            </td>
            <td data-label={c.perTx} className="num">
              {amount(b, b.perTx)}
            </td>
            <td data-label={c.approveAbove} className="num">
              {amount(b, b.approveAbove)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
