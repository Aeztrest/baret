import { docs } from "@baret/content";
import { CopyButton } from "@baret/web-ui/components/CopyButton";
import { LinkButton } from "@baret/web-ui/components/LinkButton";
import { Section, titleIdOf } from "@baret/web-ui/components/Section";
import { T } from "@baret/web-ui/lib/type";
import type { JSX } from "react";
import { sampleAnswer, sampleRequest, sampleThreatsRequest } from "../docs/samples.js";
import { ClosingBand } from "../shared/ClosingBand.js";
import { PageHero } from "../shared/PageHero.js";

/**
 * /docs: the API for developers (TASKS.md T2.4, ADR-0015). One request, the answer, the
 * routes, keys and limits, errors. Every word comes from docs.content.ts; the sample answer
 * there is a real staging answer.
 */
const CARD = "border border-[color:var(--rule)] p-5";
const CODE =
  "overflow-x-auto whitespace-pre font-mono text-xs leading-relaxed text-[color:var(--fg)] md:text-sm";

function Heading({ id, title, body }: { id: string; title: string; body?: string }): JSX.Element {
  return (
    <div className="mb-8 max-w-[60ch]">
      <h2 id={titleIdOf(id)} className={`${T.h2} text-[color:var(--fg)]`}>
        {title}
      </h2>
      {body ? <p className={`${T.lead} mt-4`}>{body}</p> : null}
    </div>
  );
}

function Quickstart(): JSX.Element {
  const q = docs.quickstart;
  return (
    <Section id="quickstart">
      <Heading id="quickstart" title={q.title} body={q.body} />
      <p className={`${T.label} mb-2`}>{q.baseLabel}</p>
      <p className="mb-8 break-all font-mono text-sm text-[color:var(--fg)]">{q.base}</p>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className={`${CARD} grid content-start gap-4`}>
          <div className="flex items-center justify-between gap-4">
            <p className={T.label}>{q.requestLabel}</p>
            <CopyButton text={sampleRequest} label={q.copy.label} done={q.copy.done} />
          </div>
          <pre className={CODE} data-testid="docs-request">
            {sampleRequest}
          </pre>
        </div>
        <div className={`${CARD} grid content-start gap-4`}>
          <p className={T.label}>{q.answerLabel}</p>
          <pre className={CODE} data-testid="docs-answer">
            {sampleAnswer}
          </pre>
        </div>
      </div>
    </Section>
  );
}

function Answer(): JSX.Element {
  const a = docs.answer;
  return (
    <Section id="answer" ground="deep">
      <Heading id="answer" title={a.title} body={a.body} />
      <dl className="grid gap-4 md:grid-cols-2">
        {a.fields.map((f) => (
          <div key={f.name} className={CARD}>
            <dt className="font-mono text-sm text-[color:var(--fg)]">{f.name}</dt>
            <dd className={`${T.body} mt-2`}>{f.body}</dd>
          </div>
        ))}
      </dl>
      <p className={`${T.statement} mt-10 max-w-[40ch] text-[color:var(--fg)]`}>{a.rule}</p>
    </Section>
  );
}

function Routes(): JSX.Element {
  const r = docs.routes;
  return (
    <Section id="routes">
      <Heading id="routes" title={r.title} body={r.body} />
      <ul className="grid gap-3">
        {r.items.map((item) => (
          <li key={item.path} className={`${CARD} grid gap-2 md:grid-cols-[minmax(0,22rem)_1fr]`}>
            <p className="break-all font-mono text-sm text-[color:var(--fg)]">
              <span className={T.label}>{item.method}</span> {item.path}
            </p>
            <p className={T.body}>{item.body}</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Keys(): JSX.Element {
  const k = docs.keys;
  return (
    <Section id="keys" ground="deep">
      <Heading id="keys" title={k.title} body={k.body} />
      <dl className="grid gap-4 md:grid-cols-2">
        {k.items.map((item) => (
          <div key={item.name} className={CARD}>
            <dt className={`${T.h3} text-[color:var(--fg)]`}>{item.name}</dt>
            <dd className={`${T.body} mt-2`}>{item.body}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-8">
        <LinkButton href={k.request.href} label={k.request.label} variant="primary" />
      </div>
    </Section>
  );
}

function Threats(): JSX.Element {
  const t = docs.threats;
  return (
    <Section id="threats">
      <Heading id="threats" title={t.title} body={t.body} />
      <h3 className={`${T.h3} text-[color:var(--fg)]`}>{t.classesTitle}</h3>
      <dl className="mt-4 grid gap-4 md:grid-cols-2">
        {Object.entries(t.classes).map(([id, c]) => (
          <div key={id} className={CARD}>
            <dt className={`${T.h3} text-[color:var(--fg)]`}>
              {c.name} <span className="font-mono text-sm text-[color:var(--fg-muted)]">{id}</span>
            </dt>
            <dd className={`${T.body} mt-2`}>{c.body}</dd>
          </div>
        ))}
      </dl>
      <h3 className={`${T.h3} mt-10 text-[color:var(--fg)]`}>{t.detailsTitle}</h3>
      <dl className="mt-4 grid gap-4 md:grid-cols-2">
        {t.details.map((d) => (
          <div key={d.name} className={CARD}>
            <dt className="font-mono text-sm text-[color:var(--fg)]">{d.name}</dt>
            <dd className={`${T.body} mt-2`}>{d.body}</dd>
          </div>
        ))}
      </dl>
      <p className={`${T.small} mt-10`}>{t.requestLabel}</p>
      <pre className={`${CARD} ${CODE} mt-2`}>{sampleThreatsRequest}</pre>
    </Section>
  );
}

function Errors(): JSX.Element {
  const e = docs.errors;
  return (
    <Section id="errors">
      <Heading id="errors" title={e.title} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] border-collapse text-left">
          <tbody>
            {e.items.map((item) => (
              <tr
                key={`${item.status}-${item.code}`}
                className="border-t border-[color:var(--rule)]"
              >
                <td className="py-3 pr-4 font-mono text-sm text-[color:var(--fg)]">
                  {item.status}
                </td>
                <td className="py-3 pr-4 font-mono text-sm text-[color:var(--fg)]">{item.code}</td>
                <td className={`${T.body} py-3`}>{item.body}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

export function Component(): JSX.Element {
  const { hero, cta } = docs;
  return (
    <div className="overflow-x-clip">
      <PageHero
        title={hero.title}
        body={hero.body}
        actions={
          <div className="flex flex-wrap gap-3">
            <LinkButton
              href={hero.actions.primary.href}
              label={hero.actions.primary.label}
              variant="primary"
            />
            <LinkButton
              href={hero.actions.secondary.href}
              label={hero.actions.secondary.label}
              variant="ghost"
            />
          </div>
        }
        after={<p className={`${T.small} mt-6 max-w-[52ch]`}>{hero.notice}</p>}
        picture={
          <pre className={`${CARD} ${CODE} max-h-[28rem]`} aria-hidden="true">
            {sampleAnswer}
          </pre>
        }
      />
      <Quickstart />
      <Answer />
      <Routes />
      <Keys />
      <Threats />
      <Errors />
      <ClosingBand
        title={cta.title}
        body={cta.body}
        primary={cta.actions.primary}
        secondary={cta.actions.secondary}
      />
    </div>
  );
}
