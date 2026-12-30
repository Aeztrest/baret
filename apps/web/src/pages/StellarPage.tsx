import { getChain } from "@baret/chains";
import { common, findings, stellar } from "@baret/content";
import type { Verdict } from "@baret/core";
import {
  demoAccounts,
  demoAnalyzeBody,
  explorerAddress,
  formatUsdc,
  readWallet,
  type ScenarioName,
  type WalletState,
} from "@baret/demo-stellar";
import { Tag } from "@baret/ui/primitives/Tag";
import { Verdict as VerdictBlock, type VerdictKind } from "@baret/ui/primitives/Verdict";
import { LinkButton } from "@baret/web-ui/components/LinkButton";
import { Section, titleIdOf } from "@baret/web-ui/components/Section";
import { T } from "@baret/web-ui/lib/type";
import { type JSX, useCallback, useEffect, useState } from "react";
import { ClosingBand } from "../shared/ClosingBand.js";
import { PageHero } from "../shared/PageHero.js";
import { ANALYZE_URL, assertAnswered, RateLimited } from "../site/api.js";
import { Card } from "../site/Card.js";
import { LeftGauge } from "../site/LeftGauge.js";

/**
 * /stellar, the Stellar agent demo panel (TASKS.md T3.5). The claim, the two lines of
 * defence and the owner, the agent's smart wallet read live from Stellar mainnet, the
 * agent's requests checked live by Baret, and the runs on chain. Every word comes from
 * stellar.content.ts; every id from the registry (@baret/chains through @baret/demo-stellar).
 *
 * Fail-closed in the UI too: a wallet that cannot be read shows no numbers, and a request
 * Baret does not answer shows as "the agent would not sign".
 */

const ACCOUNTS = demoAccounts();
const CARD =
  "rounded-[20px] border border-[color:var(--rule)] bg-[color:var(--surface,transparent)] p-6";

function Flow(): JSX.Element {
  const { labels } = stellar.wallet;
  const steps = [
    { label: labels.agent, value: ACCOUNTS.agent },
    { label: "Baret", value: "POST /v1/analyze" },
    { label: labels.wallet, value: ACCOUNTS.wallet },
    { label: labels.policy, value: ACCOUNTS.policy },
    { label: labels.merchant, value: ACCOUNTS.merchant },
  ];
  return (
    <ol className="grid gap-3">
      {steps.map((s, i) => (
        <li key={s.label} className={`${CARD} flex items-baseline gap-4`}>
          <span className={`${T.label} ${T.num}`} data-numeric="">
            {String(i + 1).padStart(2, "0")}
          </span>
          <span className="grid min-w-0 gap-1">
            <span className={T.label}>{s.label}</span>
            <span className="truncate font-mono text-sm text-[color:var(--fg)]">{s.value}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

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

function Layers(): JSX.Element {
  return (
    <Section id="layers">
      <Heading id="layers" title={stellar.layers.title} />
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {stellar.layers.items.map((item) => (
          <Card key={item.title}>
            <p className={T.label}>{item.label}</p>
            <h3 className={`${T.h3} mt-2 text-[color:var(--fg)]`}>{item.title}</h3>
            <p className={`${T.body} mt-3`}>{item.body}</p>
          </Card>
        ))}
      </div>
    </Section>
  );
}

function Row({ label, children }: { label: string; children: JSX.Element | string }): JSX.Element {
  return (
    <div className="grid gap-1 border-t border-[color:var(--rule)] py-3 sm:grid-cols-[14rem_1fr] sm:gap-4">
      <dt className={T.label}>{label}</dt>
      <dd className="min-w-0 break-words text-[color:var(--fg)]">{children}</dd>
    </div>
  );
}

function AddressLink({ id }: { id: string }): JSX.Element {
  return (
    <a
      href={explorerAddress(id)}
      target="_blank"
      rel="noreferrer"
      className="font-mono text-sm underline underline-offset-4"
    >
      {id}
    </a>
  );
}

function usdc(units: bigint): string {
  return `${formatUsdc(units)} ${stellar.wallet.unit}`;
}

type StateName = keyof typeof stellar.wallet.states;

/** What the agent may do now: the allowance's status, or that its permission ended. */
export function stateOf(w: WalletState, nowSeconds: number): StateName {
  if (w.allowance === null) return "None";
  if (w.allowance.status !== "Active") return w.allowance.status;
  return nowSeconds > w.allowance.expiresAt ? "Expired" : "Active";
}

function WalletPanel(): JSX.Element {
  const { wallet: copy } = stellar;
  const [state, setState] = useState<WalletState | "loading" | "failed">("loading");
  const load = useCallback(() => {
    setState("loading");
    readWallet().then(setState, () => setState("failed"));
  }, []);
  useEffect(load, [load]);

  const name = typeof state === "object" ? stateOf(state, Date.now() / 1000) : null;
  const a = typeof state === "object" ? state.allowance : null;
  return (
    <Section id="wallet" ground="deep">
      <Heading id="wallet" title={copy.title} body={copy.body} />
      <div className={CARD} aria-live="polite" aria-busy={state === "loading"}>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <Tag tone="neutral" size="sm">
            Stellar mainnet
          </Tag>
          {name ? (
            <Tag tone={name === "Active" ? "safe" : "blocked"} size="sm">
              {copy.states[name]}
            </Tag>
          ) : null}
        </div>
        {state === "loading" ? <p className={T.body}>{copy.loading}</p> : null}
        {state === "failed" ? (
          <div className="grid gap-3">
            <p className={T.body}>{copy.failed}</p>
            <button type="button" onClick={load} className="justify-self-start underline">
              {copy.retry}
            </button>
          </div>
        ) : null}
        {typeof state === "object" ? (
          <div className="live">
            {a ? (
              <LeftGauge left={a.availableToday} of={a.capPerDay} label={copy.labels.leftShare} />
            ) : null}
            <dl>
              <Row label={copy.labels.wallet}>
                <AddressLink id={ACCOUNTS.wallet} />
              </Row>
              <Row label={copy.labels.agent}>
                <AddressLink id={a?.signer ?? ACCOUNTS.agent} />
              </Row>
              <Row label={copy.labels.merchant}>
                <AddressLink id={ACCOUNTS.merchant} />
              </Row>
              <Row label={copy.labels.policy}>
                <AddressLink id={ACCOUNTS.policy} />
              </Row>
              {a ? (
                <>
                  <Row label={copy.labels.perPayment}>{usdc(a.capPerTx)}</Row>
                  <Row label={copy.labels.perDay}>{usdc(a.capPerDay)}</Row>
                  <Row label={copy.labels.left}>{usdc(a.availableToday)}</Row>
                  <Row label={copy.labels.until}>
                    {new Date(a.expiresAt * 1000).toISOString().replace(".000Z", "Z")}
                  </Row>
                </>
              ) : null}
              <Row label={copy.labels.balance}>{usdc(state.balance)}</Row>
              <Row label={copy.labels.ledger}>{state.ledger.toLocaleString("en-US")}</Row>
            </dl>
          </div>
        ) : null}
      </div>
    </Section>
  );
}

type Answer = Verdict | "asking" | "limited" | "failed";

async function ask(name: ScenarioName): Promise<Verdict> {
  const res = await fetch(ANALYZE_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(demoAnalyzeBody(name)),
    signal: AbortSignal.timeout(90_000),
  });
  assertAnswered(res);
  const { verdictSchema } = await import("@baret/core");
  return verdictSchema.parse(await res.json());
}

/** A finding's title from @baret/content with its placeholders filled from the verdict's values. */
function titleOf(code: string, values: Record<string, string> = {}): string {
  const title = (findings as Record<string, { title: string } | undefined>)[code]?.title ?? code;
  return title.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? `{${k}}`);
}

function RequestCard({ item }: { item: (typeof stellar.requests.items)[number] }): JSX.Element {
  const { requests: copy } = stellar;
  const [answer, setAnswer] = useState<Answer | null>(null);
  const run = () => {
    setAnswer("asking");
    ask(item.id).then(setAnswer, (err: unknown) =>
      setAnswer(err instanceof RateLimited ? "limited" : "failed"),
    );
  };
  const verdict = typeof answer === "object" && answer !== null ? answer : null;
  const kind: VerdictKind | null = verdict
    ? verdict.decision
    : answer === "failed"
      ? "unreachable"
      : null;
  return (
    <article className={`${CARD} grid content-start gap-3`}>
      <div className="flex items-center justify-between gap-3">
        <h3 className={`${T.h3} text-[color:var(--fg)]`}>{item.title}</h3>
        <Tag tone={item.expected} size="sm">
          {`${copy.expected}: ${common.verdicts[item.expected].short}`}
        </Tag>
      </div>
      <p className={T.body}>{item.body}</p>
      <button
        type="button"
        onClick={run}
        disabled={answer === "asking"}
        className="btn justify-self-start disabled:opacity-60"
      >
        {answer === "asking" ? copy.asking : copy.ask}
      </button>
      {answer === "limited" ? (
        <p role="status" className={T.body}>
          <strong>{common.rateLimited.title}.</strong> {common.rateLimited.body}
        </p>
      ) : null}
      {kind ? (
        <VerdictBlock
          kind={kind}
          label={common.verdicts[kind].label}
          body={answer === "failed" ? copy.failed : common.verdicts[kind].line}
        >
          {verdict && verdict.findings.length > 0 ? (
            <ul className="mt-2 grid gap-1 text-sm">
              {verdict.findings.map((f) => {
                const reason = (f.details as { reason?: unknown } | undefined)?.reason;
                return (
                  <li key={f.code}>
                    {titleOf(f.code, f.values)}
                    {typeof reason === "string" ? (
                      <span className="font-mono text-[color:var(--fg-muted)]">{` (${copy.reason}: ${reason})`}</span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </VerdictBlock>
      ) : null}
    </article>
  );
}

function Requests(): JSX.Element {
  return (
    <Section id="requests">
      <Heading id="requests" title={stellar.requests.title} body={stellar.requests.body} />
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {stellar.requests.items.map((item) => (
          <RequestCard key={item.id} item={item} />
        ))}
      </div>
    </Section>
  );
}

/** A recorded transaction's explorer page, from its chain's registry entry. */
function txHref(chain: string, hash: string): string | null {
  return getChain(chain)?.explorer.tx.replace("{hash}", hash) ?? null;
}

function Runs(): JSX.Element {
  const { runs } = stellar;
  return (
    <Section id="runs" ground="deep">
      <Heading id="runs" title={runs.title} body={runs.body} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[32rem] border-collapse text-left">
          <thead>
            <tr className={T.label}>
              <th className="py-2 pr-4 font-normal">{runs.head.request}</th>
              <th className="py-2 font-normal">{runs.head.chain}</th>
            </tr>
          </thead>
          <tbody>
            {runs.rows.map((r) => (
              <tr key={r.title} className="border-t border-[color:var(--rule)] align-top">
                <td className="py-3 pr-4 text-[color:var(--fg)]">{r.title}</td>
                <td className="py-3">
                  <span className="block">{r.chain}</span>
                  {r.txs.map((t) => {
                    const href = txHref(t.chain, t.hash);
                    return href ? (
                      <a
                        key={t.hash}
                        className="mr-4 underline underline-offset-4"
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {runs.viewTx.replace("{label}", t.label)}
                      </a>
                    ) : null;
                  })}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

export function Component(): JSX.Element {
  const { hero, cta } = stellar;
  return (
    <div className="overflow-x-clip">
      <PageHero
        title={hero.title}
        body={hero.body}
        actions={
          <>
            <LinkButton
              href={hero.actions.primary.href}
              label={hero.actions.primary.label}
              variant="primary"
              size="lg"
              icon="arrow-down"
              fullOnPhone
            />
            <LinkButton
              href={hero.actions.secondary.href}
              label={hero.actions.secondary.label}
              variant="ghost"
              size="lg"
              fullOnPhone
            />
          </>
        }
        after={<p className={T.small}>{hero.notice}</p>}
        picture={<Flow />}
      />
      <Layers />
      <WalletPanel />
      <Requests />
      <Runs />
      <ClosingBand
        title={cta.title}
        body={cta.body}
        primary={cta.actions.primary}
        secondary={cta.actions.secondary}
      />
    </div>
  );
}
