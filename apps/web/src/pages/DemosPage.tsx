import { hub } from "@baret/content";
import { T } from "@baret/web-ui/lib/type";
import { ArrowRight } from "lucide-react";
import type { JSX } from "react";
import { Link } from "react-router";
import { ClosingBand } from "../shared/ClosingBand.js";
import { PageHero } from "../shared/PageHero.js";
import { SCENARIOS } from "../sites/scenarios.js";

/** /showcase (TF.9): the agent demos first, then the six staged sites, as one list each. */
interface Demo {
  readonly name: string;
  readonly body: string;
  readonly where: string;
  readonly href: string;
}

function DemoList({ items }: { items: readonly Demo[] }): JSX.Element {
  return (
    <ul className="demos">
      {items.map((d) => (
        <li key={d.href}>
          <Link to={d.href} viewTransition>
            <h3 className="demo-name">{d.name}</h3>
            <p>{d.body}</p>
            <p className="demo-where">{d.where}</p>
            <ArrowRight aria-hidden="true" className="size-5 max-md:hidden" strokeWidth={1.75} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function Component(): JSX.Element {
  const { agents, staged, cta } = hub;
  return (
    <>
      <PageHero title={hub.title} body={hub.body} />
      <section className="wrap" aria-labelledby="agents-title">
        <h2 id="agents-title" className={`${T.h3Large} mb-5`}>
          {agents.title}
        </h2>
        <DemoList items={agents.items} />
      </section>
      <section className="wrap section" aria-labelledby="staged-title">
        <h2 id="staged-title" className={T.h3Large}>
          {staged.title}
        </h2>
        <p className={`${T.body} mt-2 mb-6 max-w-[68ch]`}>{staged.body}</p>
        <DemoList
          items={SCENARIOS.map((s) => ({
            name: s.name,
            body: s.summary,
            where: staged.where,
            href: `/${s.slug}`,
          }))}
        />
      </section>
      <ClosingBand
        title={cta.title}
        body={cta.body}
        primary={cta.actions.primary}
        secondary={cta.actions.secondary}
      />
    </>
  );
}
