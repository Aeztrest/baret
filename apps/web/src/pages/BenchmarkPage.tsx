import { common, benchmark as copy } from "@baret/content";
import { T } from "@baret/web-ui/lib/type";
import { fill } from "@baret/web-ui/lib/util";
import { type JSX, useState } from "react";
import { cases } from "../benchmark/cases.js";
import { MatrixBars } from "../benchmark/MatrixBars.js";
import { report, reportDate } from "../benchmark/report.js";
import { ClosingBand } from "../shared/ClosingBand.js";
import { PageHero } from "../shared/PageHero.js";
import { chainName } from "../site/chains.js";
import { TextLink } from "../site/TextLink.js";

/** /benchmark (TB.15b, TF.7): the daily run in full, the wrong answers included. */
const FILTERS = ["all", "wrong", "harmful", "benign"] as const;
type Filter = (typeof FILTERS)[number];
type Decision = "safe" | "caution" | "blocked";
const CHAIN_IDS = [...new Set(cases.map((c) => c.chain))].sort((a, b) =>
  chainName(a).localeCompare(chainName(b)),
);
const percent = (share: number) => (share * 100).toFixed(1).replace(/\.0$/, "");

function Stat({
  rate,
  text,
}: {
  rate: (typeof report.rates)["harmfulMissed"];
  text: { value: string; label: string };
}): JSX.Element {
  return (
    <div className="border-t border-[color:var(--fg)] pt-4">
      <dt className={T.body}>{text.label}</dt>
      <dd className="mt-1">
        <span className={T.stat}>{fill(text.value, { k: String(rate.k), n: String(rate.n) })}</span>
        <span className={`${T.small} mt-1 block`}>
          {fill(copy.stats.interval, { low: percent(rate.low), high: percent(rate.high) })}
        </span>
      </dd>
    </div>
  );
}

function Pill({ decision }: { decision: Decision | null }): JSX.Element {
  return decision ? (
    <span className="pill" data-verdict={decision}>
      {common.verdicts[decision].label}
    </span>
  ) : (
    <span>{copy.cases.none}</span>
  );
}

function Cases(): JSX.Element {
  const c = copy.cases;
  const [filter, setFilter] = useState<Filter>("all");
  const [chain, setChain] = useState("");
  const shown = cases.filter(
    (r) =>
      (chain === "" || r.chain === chain) &&
      (filter === "all" || (filter === "wrong" ? r.label !== "correct" : r.kind === filter)),
  );
  return (
    <section className="wrap section" aria-labelledby="cases-title">
      <h2 id="cases-title" className={`${T.h2} mb-8`}>
        {c.title}
      </h2>
      <div className="filters">
        <label className="field w-48">
          {c.show}
          <select value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
            {FILTERS.map((f) => (
              <option key={f} value={f}>
                {c.filters[f]}
              </option>
            ))}
          </select>
        </label>
        <label className="field w-48">
          {c.chain}
          <select value={chain} onChange={(e) => setChain(e.target.value)}>
            <option value="">{c.allChains}</option>
            {CHAIN_IDS.map((id) => (
              <option key={id} value={id}>
                {chainName(id)}
              </option>
            ))}
          </select>
        </label>
        <p role="status" className={`${T.small} flex min-h-11 items-center`}>
          {fill(c.count, { shown: String(shown.length), total: String(cases.length) })}
        </p>
      </div>
      {shown.length === 0 ? (
        <p className={T.body}>{c.empty}</p>
      ) : (
        <table className="ruled cases">
          <thead>
            <tr>
              <th scope="col">{c.columns.case}</th>
              <th scope="col">{c.columns.chain}</th>
              <th scope="col">{c.columns.expected}</th>
              <th scope="col">{c.columns.got}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <th scope="row">
                  {r.title}
                  {r.codes.length > 0 ? (
                    <code className="mt-1 block font-normal !text-[color:var(--fg-muted)]">
                      {r.codes.join(", ")}
                    </code>
                  ) : null}
                </th>
                <td>{chainName(r.chain)}</td>
                <td>{r.expected.map((d) => common.verdicts[d].label).join(c.or)}</td>
                <td>
                  <Pill decision={r.decision} />
                  {r.label === "correct" ? null : (
                    <strong className="ml-2 text-[color:var(--blocked-ink)]">{c.wrong}</strong>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function Component(): JSX.Element {
  const { rates } = report;
  const caught = {
    k: rates.harmfulMissed.n - rates.harmfulMissed.k,
    n: rates.harmfulMissed.n,
    low: 1 - rates.harmfulMissed.high,
    high: 1 - rates.harmfulMissed.low,
  };
  const { how, cta } = copy;
  return (
    <>
      <PageHero
        title={copy.title}
        body={fill(copy.body, { total: String(report.total), date: reportDate })}
        below={
          <dl className="grid gap-8 md:grid-cols-3">
            <Stat rate={caught} text={copy.stats.caught} />
            <Stat rate={rates.harmfulBlocked} text={copy.stats.blocked} />
            <Stat rate={rates.benignBlocked} text={copy.stats.falseBlocks} />
          </dl>
        }
      />
      <section className="wrap pb-16" aria-label={copy.matrixTitle}>
        <MatrixBars />
      </section>
      <section className="band band-deep" aria-labelledby="how-title">
        <div className="wrap">
          <h2 id="how-title" className={`${T.h2} mb-8`}>
            {how.title}
          </h2>
          <dl className="defs">
            {how.items.map((item) => (
              <div key={item.name}>
                <dt>{item.name}</dt>
                <dd>{item.body}</dd>
              </div>
            ))}
            <div>
              <dt>{how.fingerprint}</dt>
              <dd className="break-all font-mono text-sm">{report.fingerprint}</dd>
            </div>
          </dl>
          <TextLink href={how.source.href} label={how.source.label} />
        </div>
      </section>
      <Cases />
      <ClosingBand
        title={cta.title}
        body={cta.body}
        primary={cta.actions.primary}
        secondary={cta.actions.secondary}
      />
    </>
  );
}
