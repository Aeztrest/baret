import { integrations } from "@baret/content";
import { LinkButton } from "@baret/web-ui/components/LinkButton";
import { T } from "@baret/web-ui/lib/type";
import { fill } from "@baret/web-ui/lib/util";
import type { JSX } from "react";
import { sampleEvm, sampleNear, sampleStellar } from "../docs/samples.js";
import { ClosingBand } from "../shared/ClosingBand.js";
import { PageHero } from "../shared/PageHero.js";
import { ChainLink } from "../site/ChainLink.js";
import { CodeTabs } from "../site/CodeTabs.js";
import { type ChainFile, MAINNETS, NEXT, TESTNETS } from "../site/chains.js";
import { TextLink } from "../site/TextLink.js";

const { chains } = integrations;

function ChainTable({ title, list }: { title: string; list: readonly ChainFile[] }): JSX.Element {
  const c = chains.columns;
  return (
    <>
      <h3 className={`${T.h3} mt-10 mb-3`}>{title}</h3>
      <table className="ruled">
        <thead>
          <tr>
            <th scope="col">{c.name}</th>
            <th scope="col">{c.id}</th>
            <th scope="col">{c.check}</th>
            <th scope="col">{c.limit}</th>
          </tr>
        </thead>
        <tbody>
          {list.map(({ id, name, features }) => (
            <tr key={id}>
              <th scope="row">
                <ChainLink id={id} name={name} />
              </th>
              <td>
                <code>{id}</code>
              </td>
              <td>{chains.simulation[features.simulation]}</td>
              <td>{chains.limit[features.spendLimit ?? "none"]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/** /integrations (TF.20): the steps, every chain from the registry, and what each family takes. */
export function Component(): JSX.Element {
  const { steps, families, uses, closing } = integrations;
  return (
    <>
      <PageHero
        title={integrations.title}
        body={integrations.body}
        actions={
          <>
            <LinkButton
              href={integrations.actions.primary.href}
              label={integrations.actions.primary.label}
              variant="primary"
              size="lg"
            />
            <LinkButton
              href={integrations.actions.secondary.href}
              label={integrations.actions.secondary.label}
              variant="ghostInverse"
              size="lg"
            />
          </>
        }
      />
      <section id="chains" className="wrap section" aria-labelledby="chains-title">
        <div className="section-head !mb-0">
          <h2 id="chains-title" className={T.h2}>
            {chains.title}
          </h2>
          <p className={T.lead}>{chains.body}</p>
        </div>
        <ChainTable title={chains.groups.mainnet} list={MAINNETS} />
        <ChainTable title={chains.groups.testnet} list={TESTNETS} />
        {NEXT.length > 0 ? (
          <p className={`${T.body} mt-6`}>
            {fill(chains.next, { chains: NEXT.map((c) => c.name).join(", ") })}
          </p>
        ) : null}
        <dl className="defs mt-10">
          {chains.notes.map((n) => (
            <div key={n.name}>
              <dt>{n.name}</dt>
              <dd>{n.body}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="band band-deep" aria-labelledby="steps-title">
        <div className="wrap">
          <h2 id="steps-title" className={`${T.h2} mb-8`}>
            {steps.title}
          </h2>
          <dl className="defs">
            {steps.items.map((s) => (
              <div key={s.name}>
                <dt>{s.name}</dt>
                <dd>{s.body}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
      <section className="band band-ink" data-band="dark" aria-labelledby="families-title">
        <div className="wrap">
          <div className="section-head">
            <h2 id="families-title" className={T.h2}>
              {families.title}
            </h2>
            <p className="band-lead">{families.body}</p>
          </div>
          <CodeTabs
            label={families.tabs.label}
            copy={families.copy}
            tabs={[
              { id: "evm", label: families.tabs.evm, code: sampleEvm },
              { id: "stellar", label: families.tabs.stellar, code: sampleStellar },
              { id: "near", label: families.tabs.near, code: sampleNear },
            ]}
          />
          <dl className="points">
            {families.kinds.map((k) => (
              <div key={k.name}>
                <dt>{k.name}</dt>
                <dd>{k.body}</dd>
              </div>
            ))}
          </dl>
          <TextLink href={families.more.href} label={families.more.label} />
        </div>
      </section>
      <section className="wrap section" aria-labelledby="uses-title">
        <h2 id="uses-title" className={`${T.h2} mb-8`}>
          {uses.title}
        </h2>
        <dl className="defs">
          {uses.items.map((u) => (
            <div key={u.name}>
              <dt>{u.name}</dt>
              <dd>
                {u.body}
                <span className="block text-[color:var(--fg)]">
                  <TextLink href={u.link.href} label={u.link.label} />
                </span>
              </dd>
            </div>
          ))}
        </dl>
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
