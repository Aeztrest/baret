import { home } from "@baret/content";
import { T } from "@baret/web-ui/lib/type";
import { fill } from "@baret/web-ui/lib/util";
import type { JSX } from "react";
import { MatrixBars } from "../benchmark/MatrixBars.js";
import { report, reportDate, totalOf } from "../benchmark/report.js";
import { PaymentCheck } from "../check/PaymentCheck.js";
import { sampleAnswer, sampleRequest, sampleTs } from "../docs/samples.js";
import { Attacks } from "../landing/Attacks.js";
import { Hero } from "../landing/Hero.js";
import { LimitTank } from "../landing/LimitTank.js";
import { ClosingBand } from "../shared/ClosingBand.js";
import { Card } from "../site/Card.js";
import { ChainLink } from "../site/ChainLink.js";
import { CodeTabs } from "../site/CodeTabs.js";
import { Count } from "../site/Count.js";
import { MAINNETS } from "../site/chains.js";
import { TextLink } from "../site/TextLink.js";

/**
 * The landing (TF.2, TF.14): the question on the first screen, then the working check, what it
 * stops, how to call it, the limit that holds when it is skipped, and the public test results.
 * Words come from home.content.ts, numbers from the benchmark report and the chain registry.
 */
export function Component(): JSX.Element {
  const { chains, integrate, limits, proof, pricing, closing } = home;
  return (
    <>
      <Hero />
      <PaymentCheck />
      <Attacks />

      <section className="band band-ink" data-band="dark" aria-labelledby="integrate-title">
        <div className="wrap">
          <div className="section-head">
            <h2 id="integrate-title" className={T.h2}>
              {integrate.title}
            </h2>
            <p className="band-lead">{integrate.body}</p>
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
          <dl className="points">
            {integrate.points.map((p) => (
              <div key={p.title}>
                <dt>{p.title}</dt>
                <dd>{p.body}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="wrap chains">
          <h3>{chains.title}</h3>
          <ul>
            {MAINNETS.map((c) => (
              <li key={c.id}>
                <ChainLink id={c.id} name={c.name} />
              </li>
            ))}
          </ul>
          <p>{chains.note}</p>
          <TextLink href={chains.more.href} label={chains.more.label} />
        </div>
      </section>

      <section className="band band-signal" aria-labelledby="limits-title">
        <div className="wrap">
          <div className="section-head">
            <h2 id="limits-title" className={T.h2}>
              {limits.title}
            </h2>
            <p>{limits.body}</p>
          </div>
          <LimitTank />
          <dl className="states">
            {limits.rows.map((r) => (
              <div key={r.family}>
                <dt>{r.family}</dt>
                <dd>{r.how}</dd>
                <dd className="states-now">{r.state}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="wrap section" aria-labelledby="proof-title">
        <div className="section-head">
          <h2 id="proof-title" className={T.h2}>
            {proof.title}
          </h2>
          <p className={T.lead}>{fill(proof.body, { total: String(report.total) })}</p>
        </div>
        <div className="proof">
          <p className="proof-big">
            <strong>
              <Count to={report.matrix.harmful.safe} />
            </strong>
            {fill(proof.missedOf, { count: String(totalOf(report.matrix.harmful)) })}
          </p>
          <MatrixBars />
        </div>
        <div className="proof-foot">
          <p>{fill(proof.date, { date: reportDate })}</p>
          <TextLink href={proof.action.href} label={proof.action.label} />
        </div>
      </section>

      <section className="wrap" aria-labelledby="price-title">
        <Card className="price-line">
          <h2 id="price-title" className={T.h3Large}>
            {pricing.title}
          </h2>
          <p className={T.body}>{pricing.body}</p>
          <TextLink href={pricing.action.href} label={pricing.action.label} />
        </Card>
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
