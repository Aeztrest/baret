import { getChain } from "@baret/chains";
import { common, findings, near } from "@baret/content";
import type { Verdict } from "@baret/core";
import {
  demoAccounts,
  demoAnalyzeBody,
  explorerAccount,
  formatNear,
  type MarketNetwork,
  marketBrief,
  readVault,
  type ScenarioName,
  transferBody,
  type VaultState,
} from "@baret/demo-near";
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
 * /near, the NEAR agent demo panel (TASKS.md TN.9). The claim, the two lines of
 * defence, the vault read live from NEAR testnet, the agent's requests checked live by
 * Baret, hiring Baret on Agent Market with a brief built here, and the recorded runs. Every word comes from near.content.ts;
 * every account id from the registry (@baret/chains through @baret/demo-near).
 *
 * Fail-closed in the UI too: a vault that cannot be read shows no numbers, and a
 * request Baret does not answer shows as "the agent would not sign".
 */

const ACCOUNTS = demoAccounts();
const CARD =
  "rounded-[20px] border border-[color:var(--rule)] bg-[color:var(--surface,transparent)] p-6";

function Flow(): JSX.Element {
  const steps = [
    { label: near.vault.labels.agent, value: ACCOUNTS.agent },
    { label: "Baret", value: "POST /v1/analyze" },
    { label: near.vault.labels.account, value: ACCOUNTS.vault },
    { label: near.vault.labels.receivers, value: ACCOUNTS.shop },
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
      <Heading id="layers" title={near.layers.title} />
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {near.layers.items.map((item) => (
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

function AccountLink({ id }: { id: string }): JSX.Element {
  return (
    <a
      href={explorerAccount(id)}
      target="_blank"
      rel="noreferrer"
      className="font-mono text-sm underline underline-offset-4"
    >
      {id}
    </a>
  );
}

function amount(yocto: bigint): string {
  return `${formatNear(yocto)} ${near.vault.unit}`;
}

function VaultPanel(): JSX.Element {
  const { vault: copy } = near;
  const [state, setState] = useState<VaultState | "loading" | "failed">("loading");
  const load = useCallback(() => {
    setState("loading");
    readVault(ACCOUNTS.vault).then(setState, () => setState("failed"));
  }, []);
  useEffect(load, [load]);

  const native =
    typeof state === "object" ? state.limits.find((l) => l.asset === "native") : undefined;
  return (
    <Section id="vault" ground="deep">
      <Heading id="vault" title={copy.title} body={copy.body} />
      <div className={CARD} aria-live="polite" aria-busy={state === "loading"}>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <Tag tone="neutral" size="sm">
            NEAR testnet
          </Tag>
          {typeof state === "object" ? (
            <Tag tone={state.paused ? "blocked" : "safe"} size="sm">
              {state.paused ? copy.paused : copy.active}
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
            {native ? (
              <LeftGauge
                left={native.perDay - state.spentToday}
                of={native.perDay}
                label={copy.labels.leftShare}
              />
            ) : null}
            <dl>
              <Row label={copy.labels.account}>
                <AccountLink id={ACCOUNTS.vault} />
              </Row>
              <Row label={copy.labels.owner}>
                <AccountLink id={state.owner} />
              </Row>
              <Row label={copy.labels.agent}>
                <span className="grid gap-1">
                  {state.agents.map((a) => (
                    <AccountLink key={a} id={a} />
                  ))}
                </span>
              </Row>
              <Row label={copy.labels.receivers}>
                <span className="grid gap-1">
                  {state.receivers.map((r) => (
                    <AccountLink key={r} id={r} />
                  ))}
                </span>
              </Row>
              {native ? (
                <>
                  <Row label={copy.labels.perTransfer}>{amount(native.perTransfer)}</Row>
                  <Row label={copy.labels.perDay}>{amount(native.perDay)}</Row>
                </>
              ) : null}
              <Row label={copy.labels.spent}>{amount(state.spentToday)}</Row>
              <Row label={copy.labels.next}>{amount(state.nextTransferMax)}</Row>
              <Row label={copy.labels.balance}>{amount(state.balance)}</Row>
              <Row label={copy.labels.version}>{state.version ?? "0.1.0"}</Row>
              <Row label={copy.labels.keys}>
                {state.accessKeys === 0 ? copy.locked : `${state.accessKeys}. ${copy.unlocked}`}
              </Row>
              <Row label={copy.labels.block}>{state.block.toLocaleString("en-US")}</Row>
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

/** A finding's title from @baret/content with its placeholders ({address}, …) filled
 *  from the verdict's values; a value the verdict did not send stays as its name. */
export function titleOf(code: string, values: Record<string, string> = {}): string {
  const title = (findings as Record<string, { title: string } | undefined>)[code]?.title ?? code;
  return title.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? `{${k}}`);
}

function RequestCard({ item }: { item: (typeof near.requests.items)[number] }): JSX.Element {
  const { requests: copy } = near;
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
      <Heading id="requests" title={near.requests.title} body={near.requests.body} />
      <div className="grid gap-4 md:grid-cols-2">
        {near.requests.items.map((item) => (
          <RequestCard key={item.id} item={item} />
        ))}
      </div>
    </Section>
  );
}

type Pick = ScenarioName | "custom";
const FIELD =
  "w-full border border-[color:var(--rule)] bg-transparent px-3 py-2 font-mono text-sm text-[color:var(--fg)]";

/**
 * Hire Baret on Agent Market without writing JSON: pick one of the requests above, or
 * type a NEAR transfer, and the brief is built here (`marketBrief`, read back by the
 * market agent's `briefToBody`). Nothing is sent from this block: the buyer copies the
 * brief and hires on market.near.ai.
 */
function Market(): JSX.Element {
  const { market: copy } = near;
  const [pick, setPick] = useState<Pick>("pay");
  const [network, setNetwork] = useState<MarketNetwork>("near:testnet");
  const [signer, setSigner] = useState("");
  const [receiver, setReceiver] = useState("");
  const [amount, setAmount] = useState("");
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);

  const custom = pick === "custom" ? transferBody({ network, signer, receiver, amount }) : null;
  const brief =
    pick === "custom"
      ? custom?.ok
        ? marketBrief(custom.body, copy.line)
        : null
      : marketBrief(demoAnalyzeBody(pick), copy.line);
  const problem = custom && !custom.ok && (signer || receiver || amount) ? custom.problem : null;

  const choose = (p: Pick) => {
    setPick(p);
    setCopied(null);
  };
  const copyBrief = () => {
    if (!brief) return;
    navigator.clipboard.writeText(brief).then(
      () => setCopied("yes"),
      () => setCopied("failed"),
    );
  };

  return (
    <Section id="market" ground="deep">
      <Heading id="market" title={copy.title} body={copy.body} />
      <ol className="mb-8 grid gap-3 md:grid-cols-3">
        {copy.steps.map((step, i) => (
          <li key={step} className={`${CARD} flex items-baseline gap-4`}>
            <span className={`${T.label} ${T.num}`} data-numeric="">
              {String(i + 1).padStart(2, "0")}
            </span>
            <span className={T.body}>{step}</span>
          </li>
        ))}
      </ol>
      <div className="grid gap-6 lg:grid-cols-2">
        <fieldset className={`${CARD} grid content-start gap-2`}>
          <legend className={`${T.label} float-left mb-1`}>{copy.pick}</legend>
          {near.requests.items.map((item) => (
            <label key={item.id} className="flex cursor-pointer items-baseline gap-3 py-1">
              <input
                type="radio"
                name="market-pick"
                checked={pick === item.id}
                onChange={() => choose(item.id)}
              />
              <span className="text-[color:var(--fg)]">{item.title}</span>
              <Tag tone={item.expected} size="sm">
                {common.verdicts[item.expected].short}
              </Tag>
            </label>
          ))}
          <label className="flex cursor-pointer items-baseline gap-3 py-1">
            <input
              type="radio"
              name="market-pick"
              checked={pick === "custom"}
              onChange={() => choose("custom")}
            />
            <span className="text-[color:var(--fg)]">{copy.custom}</span>
          </label>
          {pick === "custom" ? (
            <div className="mt-3 grid gap-3">
              <label className="grid gap-1">
                <span className={T.label}>{copy.fields.network}</span>
                <select
                  className={FIELD}
                  value={network}
                  onChange={(e) => setNetwork(e.target.value as MarketNetwork)}
                >
                  {(Object.keys(copy.networks) as MarketNetwork[]).map((n) => (
                    <option key={n} value={n}>
                      {copy.networks[n]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1">
                <span className={T.label}>{copy.fields.signer}</span>
                <input
                  className={FIELD}
                  value={signer}
                  placeholder={copy.placeholders.signer}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) => setSigner(e.target.value)}
                />
              </label>
              <label className="grid gap-1">
                <span className={T.label}>{copy.fields.receiver}</span>
                <input
                  className={FIELD}
                  value={receiver}
                  placeholder={copy.placeholders.receiver}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) => setReceiver(e.target.value)}
                />
              </label>
              <label className="grid gap-1">
                <span className={T.label}>{copy.fields.amount}</span>
                <input
                  className={FIELD}
                  value={amount}
                  placeholder={copy.placeholders.amount}
                  inputMode="decimal"
                  autoComplete="off"
                  onChange={(e) => setAmount(e.target.value)}
                />
              </label>
              {problem ? (
                <p className={T.small} role="status">
                  {copy.problems[problem]}
                </p>
              ) : null}
            </div>
          ) : null}
        </fieldset>
        <div className={`${CARD} grid content-start gap-4`}>
          <p className={T.label}>{copy.briefLabel}</p>
          <pre
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region needs a tab stop
            tabIndex={0}
            className="max-h-80 overflow-auto whitespace-pre-wrap break-all font-mono text-xs text-[color:var(--fg)]"
            data-testid="market-brief"
          >
            {brief ?? copy.problems.signer}
          </pre>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={copyBrief}
              disabled={!brief}
              className="btn disabled:opacity-60"
            >
              {copy.copy}
            </button>
            <LinkButton href={copy.open.href} label={copy.open.label} variant="primary" newTab />
          </div>
          <p className={T.small} aria-live="polite">
            {copied === "yes" ? copy.copied : copied === "failed" ? copy.copyFailed : ""}
          </p>
          <p className={T.small}>{copy.note}</p>
        </div>
      </div>
    </Section>
  );
}

/** A recorded transaction's explorer page, from its chain's registry entry. */
function txHref(chain: string, hash: string): string | null {
  return getChain(chain)?.explorer.tx.replace("{hash}", hash) ?? null;
}

function Runs(): JSX.Element {
  const { runs } = near;
  return (
    <Section id="runs">
      <Heading id="runs" title={runs.title} body={runs.body} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] border-collapse text-left">
          <thead>
            <tr className={T.label}>
              <th className="py-2 pr-4 font-normal">{runs.head.request}</th>
              <th className="py-2 pr-4 font-normal">{runs.head.baret}</th>
              <th className="py-2 font-normal">{runs.head.chain}</th>
            </tr>
          </thead>
          <tbody>
            {runs.rows.map((r) => (
              <tr key={r.title} className="border-t border-[color:var(--rule)] align-top">
                <td className="py-3 pr-4 text-[color:var(--fg)]">{r.title}</td>
                <td className="py-3 pr-4">{r.baret}</td>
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
  const { hero, cta } = near;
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
      <VaultPanel />
      <Requests />
      <Market />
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
