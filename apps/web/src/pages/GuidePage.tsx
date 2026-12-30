import { type Guide, type GuideKey, guides } from "@baret/content";
import { LinkButton } from "@baret/web-ui/components/LinkButton";
import { T } from "@baret/web-ui/lib/type";
import type { JSX } from "react";
import { useLocation } from "react-router";
import { NewTabLink } from "../components/NewTabLink.js";
import { agentSamples } from "../docs/agent-samples.js";
import { routeKeyFor } from "../routes.js";
import { ClosingBand } from "../shared/ClosingBand.js";
import { PageHero } from "../shared/PageHero.js";
import { CodeTabs } from "../site/CodeTabs.js";
import { TextLink } from "../site/TextLink.js";

type Section = Guide["sections"][number];

function Table({ table }: { table: NonNullable<Section["table"]> }): JSX.Element {
  return (
    <table className="ruled">
      <thead>
        <tr>
          {table.columns.map((c) => (
            <th key={c} scope="col">
              {c}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {table.rows.map((row) => (
          <tr key={row.name}>
            <th scope="row" className="max-md:[overflow-wrap:anywhere]">
              {row.name}
              {row.source ? (
                <NewTabLink
                  href={row.source}
                  className="chain-link mt-1 block text-sm font-normal text-[color:var(--fg-muted)]"
                >
                  {guides.source}
                </NewTabLink>
              ) : null}
            </th>
            {row.cells.map((cell, i) => (
              <td key={table.columns[i + 1]}>
                {/* The column's name, where a narrow screen hides the head of the table. */}
                <span className="block text-sm font-medium text-[color:var(--fg)] md:hidden">
                  {table.columns[i + 1]}
                </span>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A guide (TF.25): the answer first, then its sections, questions and where to read on. */
export function Component(): JSX.Element {
  const path = useLocation().pathname.replace(/\/+$/, "");
  const guide: Guide = guides[routeKeyFor(path) as GuideKey];
  const { actions, closing, more } = guides;
  return (
    <>
      <PageHero
        title={guide.title}
        body={guide.body}
        actions={
          <>
            <LinkButton
              href={actions.primary.href}
              label={actions.primary.label}
              variant="primary"
              size="lg"
            />
            <LinkButton
              href={actions.secondary.href}
              label={actions.secondary.label}
              variant="ghostInverse"
              size="lg"
            />
          </>
        }
      />
      {guide.sections.map((s, i) => (
        <section
          key={s.id}
          id={s.id}
          className={i % 2 === 0 ? "section" : "band band-deep"}
          aria-labelledby={`${s.id}-title`}
        >
          <div className="wrap">
            <div className="section-head">
              <h2 id={`${s.id}-title`} className={T.h2}>
                {s.title}
              </h2>
              {s.body ? <p className={T.lead}>{s.body}</p> : null}
            </div>
            {s.code ? (
              <div className="mb-10">
                <CodeTabs
                  label={guides.code.label}
                  copy={guides.code.copy}
                  tabs={agentSamples[s.code]}
                />
              </div>
            ) : null}
            {s.items ? (
              <dl className="defs">
                {s.items.map((item) => (
                  <div key={item.name}>
                    <dt>{item.name}</dt>
                    <dd>{item.body}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {s.table ? <Table table={s.table} /> : null}
            {s.link ? (
              <div className="mt-8">
                <TextLink href={s.link.href} label={s.link.label} />
              </div>
            ) : null}
          </div>
        </section>
      ))}
      <section
        className={guide.sections.length % 2 === 0 ? "section" : "band band-deep"}
        aria-labelledby="questions-title"
      >
        <div className="wrap">
          <h2 id="questions-title" className={`${T.h2} mb-8`}>
            {guide.questions.title}
          </h2>
          <dl className="defs">
            {guide.questions.items.map(({ q, a }) => (
              <div key={q}>
                <dt>{q}</dt>
                <dd>{a}</dd>
              </div>
            ))}
          </dl>
          <nav aria-labelledby="more-title" className="mt-12">
            <h3 id="more-title" className={T.h3}>
              {more.title}
            </h3>
            <ul className="mt-2 grid justify-items-start gap-1">
              {guide.related.map((key) => (
                <li key={key}>
                  <TextLink {...more.links[key]} />
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </section>
      <ClosingBand
        title={closing.title}
        body={closing.body}
        primary={actions.primary}
        secondary={{ label: more.links.docs.label, href: more.links.docs.href }}
      />
    </>
  );
}
