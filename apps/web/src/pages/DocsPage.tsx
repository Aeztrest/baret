import { docs, findings } from "@baret/content";
import { CopyButton } from "@baret/web-ui/components/CopyButton";
import { LinkButton } from "@baret/web-ui/components/LinkButton";
import { T } from "@baret/web-ui/lib/type";
import { fill } from "@baret/web-ui/lib/util";
import { type JSX, type ReactNode, useEffect, useRef, useState } from "react";
import { sampleAnswer, sampleRequest, sampleThreatsRequest, sampleTs } from "../docs/samples.js";
import { useProvideStops } from "../layouts/barStops.js";
import { CodeTabs } from "../site/CodeTabs.js";
import { CHAINS } from "../site/chains.js";

/**
 * /docs: the API for developers (TF.5, ADR-0015). A section list beside one column of
 * reference. Words come from docs.content.ts, codes from the findings copy, chains from the
 * registry, samples from docs/samples.ts.
 */
const SECTIONS = [
  { id: "quickstart", title: docs.quickstart.title },
  { id: "agent", title: docs.agent.title },
  { id: "answer", title: docs.answer.title },
  { id: "chains", title: docs.chains.title },
  { id: "keys", title: docs.keys.title },
  { id: "routes", title: docs.routes.title },
  { id: "errors", title: docs.errors.title },
  { id: "threats", title: docs.threats.title },
  { id: "codes", title: docs.codes.title },
] as const;

/** The section being read: the last one whose top has passed under the header. */
function useCurrentSection(): string {
  const [current, setCurrent] = useState<string>(SECTIONS[0].id);
  useEffect(() => {
    const onScroll = () => {
      const passed = SECTIONS.filter(({ id }) => {
        const top = document.getElementById(id)?.getBoundingClientRect().top;
        return top !== undefined && top < 160;
      });
      const atEnd =
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      setCurrent((atEnd ? SECTIONS.at(-1) : passed.at(-1))?.id ?? SECTIONS[0].id);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return current;
}

function Part({
  id,
  title,
  body,
  children,
}: {
  id: string;
  title: string;
  body?: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <section id={id} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className={T.h3Large}>
        {title}
      </h2>
      {body ? <p className={`${T.body} max-w-[68ch]`}>{body}</p> : null}
      {children}
    </section>
  );
}

function Defs({
  items,
  code = false,
}: {
  items: readonly { readonly name: ReactNode; readonly body: string; readonly key: string }[];
  code?: boolean;
}): JSX.Element {
  return (
    <dl className="defs">
      {items.map((i) => (
        <div key={i.key}>
          <dt className={code ? "font-mono text-sm" : undefined}>{i.name}</dt>
          <dd>{i.body}</dd>
        </div>
      ))}
    </dl>
  );
}
const named = (items: readonly { readonly name: string; readonly body: string }[]) =>
  items.map((i) => ({ ...i, key: i.name }));

const CODES = Object.entries(findings as Record<string, { title: string }>).map(
  ([code, { title }]) => ({ code, title }),
);

function Codes(): JSX.Element {
  const c = docs.codes;
  const [query, setQuery] = useState("");
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = CODES.filter(({ code, title }) => {
    const text = `${code.replaceAll("_", " ")} ${code} ${title}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
  return (
    <Part id="codes" title={c.title} body={c.body}>
      <div className="filters mt-6 !mb-0">
        <label className="field w-72 max-w-full">
          {c.label}
          <input
            type="search"
            value={query}
            placeholder={c.placeholder}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <p role="status" className={`${T.small} flex min-h-11 items-center`}>
          {fill(c.count, { shown: String(shown.length), total: String(CODES.length) })}
        </p>
      </div>
      <ul className="mt-4">
        {shown.map(({ code, title }) => (
          <li
            key={code}
            className="grid gap-x-8 border-t border-[color:var(--rule)] py-3 md:grid-cols-2"
          >
            <code className="text-sm [overflow-wrap:anywhere]">{code}</code>
            <span className="text-[color:var(--fg-muted)]">{title}</span>
          </li>
        ))}
      </ul>
    </Part>
  );
}

export function Component(): JSX.Element {
  const current = useCurrentSection();
  const row = useRef<HTMLElement>(null);
  useProvideStops(SECTIONS, docs.nav, current, row);
  const { quickstart: q, agent, answer, chains, keys, routes, errors, threats } = docs;
  return (
    <div className="wrap">
      <header className="page-hero !pb-0">
        <h1 className={`${T.h1Page} max-w-[18ch]`}>{docs.title}</h1>
        <p className={`${T.lead} mt-5 max-w-[60ch]`}>{docs.body}</p>
        <p className={`${T.small} mt-4 max-w-[60ch]`}>{docs.notice}</p>
      </header>
      <div className="docs">
        <nav ref={row} className="docs-nav" aria-label={docs.nav}>
          <div>
            <ul>
              {SECTIONS.map((s) => (
                <li key={s.id}>
                  <a href={`#${s.id}`} aria-current={current === s.id ? "location" : undefined}>
                    {s.title}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </nav>

        <div className="docs-body">
          <Part id="quickstart" title={q.title} body={q.body}>
            <div className="mt-4 flex flex-wrap items-center gap-x-3 text-sm">
              <span className="text-[color:var(--fg-muted)]">{q.baseLabel}</span>
              <code>{q.base}</code>
              <CopyButton text={q.base} label={q.copy.label} done={q.copy.done} />
            </div>
            <CodeTabs
              label={q.tabs.label}
              copy={q.copy}
              tabs={[
                { id: "request", label: q.tabs.request, code: sampleRequest },
                { id: "answer", label: q.tabs.answer, code: sampleAnswer },
              ]}
            />
            <p className={`${T.small} mt-3`}>{q.trimmed}</p>
          </Part>

          <Part id="agent" title={agent.title} body={agent.body}>
            <CodeTabs
              label={agent.tabs.label}
              copy={q.copy}
              tabs={[{ id: "ts", label: agent.tabs.ts, code: sampleTs }]}
            />
            <Defs items={named(agent.fields)} code />
          </Part>

          <Part id="answer" title={answer.title} body={answer.body}>
            <Defs items={named(answer.fields)} code />
            <p className="mt-6 max-w-[60ch] border-l-4 border-[color:var(--blocked)] pl-4 font-semibold">
              {answer.rule}
            </p>
          </Part>

          <Part id="chains" title={chains.title} body={chains.body}>
            <table className="ruled">
              <thead>
                <tr>
                  <th scope="col">{chains.columns.name}</th>
                  <th scope="col">{chains.columns.id}</th>
                  <th scope="col">{chains.columns.network}</th>
                </tr>
              </thead>
              <tbody>
                {CHAINS.map((c) => (
                  <tr key={c.id}>
                    <th scope="row">{c.name}</th>
                    <td>
                      <code>{c.id}</code>
                    </td>
                    <td>
                      {c.network === "mainnet" ? chains.networks.mainnet : chains.networks.testnet}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Part>

          <Part id="keys" title={keys.title} body={keys.body}>
            <Defs items={named(keys.items)} />
            <div className="mt-6">
              <LinkButton href={keys.request.href} label={keys.request.label} variant="primary" />
            </div>
          </Part>

          <Part id="routes" title={routes.title} body={routes.body}>
            <Defs
              code
              items={routes.items.map((r) => ({
                key: r.path,
                name: `${r.method} ${r.path}`,
                body: r.body,
              }))}
            />
          </Part>

          <Part id="errors" title={errors.title}>
            <Defs
              code
              items={errors.items.map((e) => ({
                key: e.code,
                name: `${e.status} ${e.code}`,
                body: e.body,
              }))}
            />
          </Part>

          <Part id="threats" title={threats.title} body={threats.body}>
            <CodeTabs
              label={threats.requestLabel}
              copy={q.copy}
              tabs={[{ id: "threats", label: threats.requestLabel, code: sampleThreatsRequest }]}
            />
            <h3 className={`${T.h3} mt-8`}>{threats.classesTitle}</h3>
            <Defs
              items={Object.entries(threats.classes).map(([id, c]) => ({
                key: id,
                name: <span className="font-mono text-sm">{id}</span>,
                body: c.body,
              }))}
            />
            <h3 className={`${T.h3} mt-8`}>{threats.detailsTitle}</h3>
            <Defs items={named(threats.details)} />
          </Part>

          <Codes />
        </div>
      </div>
    </div>
  );
}
