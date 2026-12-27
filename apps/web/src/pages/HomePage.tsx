import { home } from "@baret/content";
import { LinkButton } from "@baret/web-ui/components/LinkButton";
import { T } from "@baret/web-ui/lib/type";
import { fill } from "@baret/web-ui/lib/util";
import type { JSX } from "react";
import { MatrixBars } from "../benchmark/MatrixBars.js";
import { report, reportDate } from "../benchmark/report.js";
import { PaymentCheck } from "../check/PaymentCheck.js";
import { sampleAnswer, sampleRequest, sampleTs } from "../docs/samples.js";
import { LimitDay } from "../landing/LimitDay.js";
import { ClosingBand } from "../shared/ClosingBand.js";
import { CodeTabs } from "../site/CodeTabs.js";
import { MAINNETS } from "../site/chains.js";
import { TextLink } from "../site/TextLink.js";

/**
 * The landing (TF.2): the check itself on the first screen, then how to call it, what it stops,
 * the limit that holds when it is skipped, and the public test results. Words come from
 * home.content.ts, numbers from the benchmark report and the chain registry.
 */
export function Component(): JSX.Element {
  const { hero, chains, integrate, attacks, limits, proof, pricing, closing } = home;
  return (
    <>
      <section className="wrap hero" aria-labelledby="hero-title">
        <div className="hero-copy">
          <h1 id="hero-title" className={T.h1}>
            {hero.title}
          </h1>
          <p className={T.lead}>{hero.body}</p>
          <div className="actions">
            <LinkButton
              href={hero.actions.primary.href}
              label={hero.actions.primary.label}
              variant="primary"
              size="lg"
            />
            <LinkButton
              href={hero.actions.secondary.href}
              label={hero.actions.secondary.label}
              size="lg"
            />
          </div>
          <p className={T.small}>{hero.note}</p>
        </div>
        <PaymentCheck />
      </section>

      <section className="wrap chains" aria-labelledby="chains-title">
        <h2 id="chains-title">{chains.title}</h2>
        <ul>
          {MAINNETS.map((c) => (
            <li key={c.id}>{c.name}</li>
          ))}
        </ul>
        <p>{chains.note}</p>
      </section>

      <section className="band band-ink" data-band="dark" aria-labelledby="integrate-title">
        <div className="wrap split">
          <div>
            <h2 id="integrate-title" className={T.h2}>
              {integrate.title}
            </h2>
            <p className="band-lead">{integrate.body}</p>
            <dl className="points">
              {integrate.points.map((p) => (
                <div key={p.title}>
                  <dt>{p.title}</dt>
                  <dd>{p.body}</dd>
                </div>
              ))}
            </dl>
          </div>
          <CodeTabs
            label={integrate.tabs.label}
            copy={integrate.copy}
            tabs={[
              { id: "ts", label: integrate.tabs.ts, code: sampleTs },
              { id: "http", label: integrate.tabs.http, code: sampleRequest },
              { id: "answer", label: integrate.tabs.answer, code: sampleAnswer },
            ]}
          />
        </div>
      </section>

      <section className="wrap section" aria-labelledby="attacks-title">
        <div className="section-head">
          <h2 id="attacks-title" className={T.h2}>
            {attacks.title}
          </h2>
          <p className={T.lead}>{attacks.body}</p>
        </div>
        <table className="ruled">
          <thead>
            <tr>
              <th scope="col">{attacks.columns.attack}</th>
              <th scope="col">{attacks.columns.detail}</th>
              <th scope="col">{attacks.columns.code}</th>
            </tr>
          </thead>
          <tbody>
            {attacks.items.map((a) => (
              <tr key={a.code}>
                <th scope="row">{a.name}</th>
                <td>{a.detail}</td>
                <td>
                  <code>{a.code}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <TextLink href={attacks.more.href} label={attacks.more.label} />
      </section>

      <section className="band band-deep" aria-labelledby="limits-title">
        <div className="wrap split split-top">
          <div>
            <h2 id="limits-title" className={T.h2}>
              {limits.title}
            </h2>
            <p className={`${T.lead} mt-5`}>{limits.body}</p>
            <dl className="states">
              {limits.rows.map((r) => (
                <div key={r.family}>
                  <dt>
                    {r.family} <span>{r.state}</span>
                  </dt>
                  <dd>{r.how}</dd>
                </div>
              ))}
            </dl>
          </div>
          <LimitDay />
        </div>
      </section>

      <section className="wrap section" aria-labelledby="proof-title">
        <div className="section-head">
          <h2 id="proof-title" className={T.h2}>
            {proof.title}
          </h2>
          <p className={T.lead}>{fill(proof.body, { total: String(report.total) })}</p>
        </div>
        <MatrixBars />
        <div className="proof-foot">
          <p>
            {report.matrix.harmful.safe === 0
              ? proof.noneMissed
              : fill(proof.missed, { count: String(report.matrix.harmful.safe) })}{" "}
            {fill(proof.date, { date: reportDate })}.
          </p>
          <TextLink href={proof.action.href} label={proof.action.label} />
        </div>
      </section>

      <section className="wrap price-line" aria-labelledby="price-title">
        <h2 id="price-title" className={T.h3Large}>
          {pricing.title}
        </h2>
        <p className={T.body}>{pricing.body}</p>
        <TextLink href={pricing.action.href} label={pricing.action.label} />
      </section>

      <ClosingBand
        title={closing.title}
        body={closing.body}
        primary={closing.actions.primary}
        secondary={closing.actions.secondary}
      />
    </>
  );
}
