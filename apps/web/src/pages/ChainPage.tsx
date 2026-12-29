import {
  type ChainPageKey,
  common,
  chainPages as copy,
  integrations,
  benchmark as results,
} from "@baret/content";
import { LinkButton } from "@baret/web-ui/components/LinkButton";
import { T } from "@baret/web-ui/lib/type";
import { fill } from "@baret/web-ui/lib/util";
import type { JSX } from "react";
import { useLocation } from "react-router";
import { cases } from "../benchmark/cases.js";
import { reportDate } from "../benchmark/report.js";
import { NewTabLink } from "../components/NewTabLink.js";
import samples from "../docs/chain-samples.json";
import { post } from "../docs/samples.js";
import { routeKeyFor } from "../routes.js";
import { PageHero } from "../shared/PageHero.js";
import { ChainLink } from "../site/ChainLink.js";
import { CodeTabs } from "../site/CodeTabs.js";
import { CHAINS, type ChainFile, MAINNETS, usdcOf } from "../site/chains.js";
import { TextLink } from "../site/TextLink.js";

const { shared } = copy;

/** An address on the chain's own explorer. */
function Address({ chain, address }: { chain: ChainFile; address: string }): JSX.Element {
  return (
    <NewTabLink
      href={chain.explorer.address.replace("{address}", address)}
      className="chain-link font-mono text-sm break-all"
    >
      {address}
    </NewTabLink>
  );
}

function Results({ chain }: { chain: ChainFile }): JSX.Element {
  const r = shared.results;
  const own = cases.filter((c) => c.chain === chain.id);
  const right = own.filter((c) => c.label === "correct").length;
  return (
    <section className="band band-deep" aria-labelledby="results-title">
      <div className="wrap">
        <div className="section-head">
          <h2 id="results-title" className={T.h2}>
            {fill(r.title, { chain: chain.name })}
          </h2>
          <p className={T.lead}>
            {fill(r.body, {
              total: String(own.length),
              chain: chain.name,
              date: reportDate,
              right: String(right),
            })}
          </p>
        </div>
        <table className="ruled cases">
          <thead>
            <tr>
              <th scope="col">{r.columns.case}</th>
              <th scope="col">{r.columns.expected}</th>
              <th scope="col">{r.columns.got}</th>
            </tr>
          </thead>
          <tbody>
            {own.map((c) => (
              <tr key={c.id}>
                <th scope="row">
                  {c.title}
                  {c.codes.length > 0 ? (
                    <code className="mt-1 block font-normal !text-[color:var(--fg-muted)]">
                      {c.codes.join(", ")}
                    </code>
                  ) : null}
                </th>
                <td>{c.expected.map((d) => common.verdicts[d].label).join(results.cases.or)}</td>
                <td>
                  {c.decision ? (
                    <span className="pill" data-verdict={c.decision}>
                      {common.verdicts[c.decision].label}
                    </span>
                  ) : (
                    results.cases.none
                  )}
                  {c.label === "correct" ? null : (
                    <strong className="ml-2 text-[color:var(--blocked-ink)]">
                      {results.cases.wrong}
                    </strong>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <TextLink href={r.more.href} label={r.more.label} />
      </div>
    </section>
  );
}

function Facts({ chain }: { chain: ChainFile }): JSX.Element {
  const f = shared.facts;
  const { simulation, limit } = integrations.chains;
  const testnet = CHAINS.find(
    (c) => c.network === "testnet" && c.name.startsWith(`${chain.name} `),
  );
  const rows: [string, JSX.Element | string][] = [
    [f.id, <code key="id">{chain.id}</code>],
    [f.native, chain.nativeAsset.symbol],
    [
      f.usdc,
      chain.usdc ? (
        <Address key="usdc" chain={chain} address={usdcOf(chain.id).address} />
      ) : (
        f.noUsdc
      ),
    ],
    [f.check, simulation[chain.features.simulation]],
    [f.floor, fill(f.floorValue, { ...chain.policyFloors, symbol: chain.nativeAsset.symbol })],
    [f.limit, limit[chain.features.spendLimit ?? "none"]],
  ];
  if (testnet) {
    rows.push([
      f.testnet,
      <span key="testnet">
        <code>{testnet.id}</code>, {limit[testnet.features.spendLimit ?? "none"]}
      </span>,
    ]);
  }
  return (
    <section className="wrap section" aria-labelledby="facts-title">
      <h2 id="facts-title" className={`${T.h2} mb-8`}>
        {fill(f.title, { chain: chain.name })}
      </h2>
      <dl className="defs">
        {rows.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {chain.wellKnown?.length ? (
        <>
          <h3 className={`${T.h3} mt-12 mb-3`}>{f.contracts}</h3>
          <dl className="defs">
            {chain.wellKnown.map((c) => (
              <div key={c.address}>
                <dt>{c.name}</dt>
                <dd>
                  <Address chain={chain} address={c.address} />
                </dd>
              </div>
            ))}
          </dl>
        </>
      ) : null}
    </section>
  );
}

/** /chains/<name> (TF.22): one chain's notes, test results, a request and its registry entry. */
export function Component(): JSX.Element {
  const path = useLocation().pathname.replace(/\/+$/, "");
  const page = copy.pages[routeKeyFor(path) as ChainPageKey];
  const chain = CHAINS.find((c) => c.id === page.chain);
  if (!chain) throw new Error(`${page.chain} is not a chain the API serves`);
  const { request, actions } = shared;
  const named = (text: string) => fill(text, { chain: chain.name });
  return (
    <>
      <PageHero
        title={named(shared.title)}
        body={page.body}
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
        after={<p className={T.small}>{shared.notice}</p>}
      />
      <section className="wrap section" aria-labelledby="notes-title">
        <h2 id="notes-title" className={`${T.h2} mb-8`}>
          {named(shared.notes)}
        </h2>
        <dl className="defs">
          {page.notes.map((n) => (
            <div key={n.name}>
              <dt>{n.name}</dt>
              <dd>{n.body}</dd>
            </div>
          ))}
        </dl>
      </section>
      <Results chain={chain} />
      <section className="band band-ink" data-band="dark" aria-labelledby="request-title">
        <div className="wrap">
          <div className="section-head">
            <h2 id="request-title" className={T.h2}>
              {named(request.title)}
            </h2>
            <p className="band-lead">{request.body}</p>
          </div>
          <CodeTabs
            label={request.label}
            copy={request.copy}
            tabs={[
              {
                id: "http",
                label: request.tab,
                code: post(samples[page.chain].body),
              },
            ]}
          />
        </div>
      </section>
      <Facts chain={chain} />
      <nav className="night" aria-labelledby="others-title">
        <div className="wrap chains !mt-0 py-16">
          <h2 id="others-title" className={T.h3Large}>
            {shared.others}
          </h2>
          <ul>
            {MAINNETS.filter((c) => c.id !== chain.id).map((c) => (
              <li key={c.id}>
                <ChainLink id={c.id} name={c.name} />
              </li>
            ))}
          </ul>
        </div>
      </nav>
    </>
  );
}
