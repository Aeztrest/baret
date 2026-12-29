import { common, x402 } from "@baret/content";
import { LinkButton } from "@baret/web-ui/components/LinkButton";
import { T } from "@baret/web-ui/lib/type";
import type { JSX } from "react";
import { sampleAnswer, sampleTs } from "../docs/samples.js";
import { ClosingBand } from "../shared/ClosingBand.js";
import { PageHero } from "../shared/PageHero.js";
import { CodeTabs } from "../site/CodeTabs.js";
import { TextLink } from "../site/TextLink.js";

type Item = { readonly name: string; readonly body: string };

function Defs({ items }: { items: readonly Item[] }): JSX.Element {
  return (
    <dl className="defs">
      {items.map((i) => (
        <div key={i.name}>
          <dt>{i.name}</dt>
          <dd>{i.body}</dd>
        </div>
      ))}
    </dl>
  );
}

/** /x402 (TF.21): the protocol, what goes wrong, the call, the rules and the limits of a check. */
export function Component(): JSX.Element {
  const { how, problems, call, rules, limits, questions, closing } = x402;
  return (
    <>
      <PageHero
        title={x402.title}
        body={x402.body}
        actions={
          <>
            <LinkButton
              href={x402.actions.primary.href}
              label={x402.actions.primary.label}
              variant="primary"
              size="lg"
            />
            <LinkButton
              href={x402.actions.secondary.href}
              label={x402.actions.secondary.label}
              variant="ghostInverse"
              size="lg"
            />
          </>
        }
      />
      <section className="wrap section" aria-labelledby="how-title">
        <h2 id="how-title" className={`${T.h2} mb-8`}>
          {how.title}
        </h2>
        <Defs items={how.items} />
      </section>
      <section className="band band-deep" aria-labelledby="problems-title">
        <div className="wrap">
          <div className="section-head">
            <h2 id="problems-title" className={T.h2}>
              {problems.title}
            </h2>
            <p className={T.lead}>{problems.body}</p>
          </div>
          <dl className="defs">
            {problems.items.map((p) => (
              <div key={p.code}>
                <dt>{p.name}</dt>
                <dd>
                  {p.body}
                  <span className="mt-2 flex flex-wrap items-center gap-3">
                    <span className="pill" data-verdict={p.decision}>
                      {common.verdicts[p.decision].label}
                    </span>
                    <code className="text-sm [overflow-wrap:anywhere]">{p.code}</code>
                  </span>
                </dd>
              </div>
            ))}
          </dl>
          <TextLink href={problems.more.href} label={problems.more.label} />
        </div>
      </section>
      <section className="band band-ink" data-band="dark" aria-labelledby="call-title">
        <div className="wrap">
          <div className="section-head">
            <h2 id="call-title" className={T.h2}>
              {call.title}
            </h2>
            <p className="band-lead">{call.body}</p>
          </div>
          <CodeTabs
            label={call.tabs.label}
            copy={call.copy}
            tabs={[
              { id: "ts", label: call.tabs.ts, code: sampleTs },
              { id: "answer", label: call.tabs.answer, code: sampleAnswer },
            ]}
          />
        </div>
      </section>
      <section className="wrap section" aria-labelledby="rules-title">
        <div className="section-head">
          <h2 id="rules-title" className={T.h2}>
            {rules.title}
          </h2>
          <p className={T.lead}>{rules.body}</p>
        </div>
        <Defs items={rules.items} />
      </section>
      <section className="band band-deep" aria-labelledby="limits-title">
        <div className="wrap">
          <h2 id="limits-title" className={`${T.h2} mb-8`}>
            {limits.title}
          </h2>
          <Defs items={limits.items} />
        </div>
      </section>
      <section className="wrap section" aria-labelledby="questions-title">
        <h2 id="questions-title" className={`${T.h2} mb-8`}>
          {questions.title}
        </h2>
        <Defs items={questions.items.map(({ q, a }) => ({ name: q, body: a }))} />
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
