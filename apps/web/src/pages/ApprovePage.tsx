import { approve as copy } from "@baret/content";
import type { ApprovalView } from "@baret/core";
import { LinkButton } from "@baret/web-ui/components/LinkButton";
import { T } from "@baret/web-ui/lib/type";
import { LoaderCircle } from "lucide-react";
import { type JSX, useEffect, useRef, useState } from "react";
import { assetAmount, chainName } from "../account/amount.js";
import { decideApproval, takeLinkToken, viewApproval } from "../account/api.js";
import { PageHero } from "../shared/PageHero.js";
import { Hold } from "../site/Hold.js";

/**
 * /approve (TB.24g-2b): opened from the approval e-mail. Shows the exact terms the agent
 * asked to pay and takes one decision. The token stays in the fragment and then in memory
 * only. Opening the page decides nothing (a mail scanner that follows links approves
 * nothing): only holding the button down does, or a second press after a question (site/Hold).
 */
const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);

type Outcome = keyof typeof copy.outcome;
type State =
  | { kind: "loading" }
  | { kind: "pending"; approval: ApprovalView }
  | { kind: "done"; outcome: Outcome }
  | { kind: "error" };

const outcomeOf = (a: ApprovalView): Outcome | null => (a.status === "pending" ? null : a.status);

function Terms({ approval }: { approval: ApprovalView }): JSX.Element {
  const t = approval.terms;
  const { amount, asset } = assetAmount(t.chain, t.asset, t.amount);
  const site = new URL(t.origin).host;
  const rows: [string, string][] = [
    [copy.terms.site, site],
    [copy.terms.amount, `${amount} ${asset}`],
    [copy.terms.payTo, t.payTo],
    [copy.terms.network, chainName(t.chain)],
    [copy.terms.expires, new Date(approval.expiresAt).toLocaleString()],
  ];
  return (
    <div className="grid gap-4">
      <p className={`${T.lead} text-[color:var(--fg)]`}>
        {fill(copy.ask, { amount, asset, site })}
      </p>
      <dl className="panel grid grid-cols-1 gap-x-8 gap-y-2 md:grid-cols-[auto_minmax(0,1fr)]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className={T.label}>{label}</dt>
            <dd className="break-all font-mono text-sm text-[color:var(--fg)]">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function Component(): JSX.Element {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const token = useRef<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    token.current = takeLinkToken();
    if (!token.current) {
      setState({ kind: "done", outcome: "invalid" });
      return;
    }
    void viewApproval(token.current).then((a) => {
      if (a === "error") setState({ kind: "error" });
      else if (a === "invalid") setState({ kind: "done", outcome: "invalid" });
      else {
        const outcome = outcomeOf(a);
        setState(outcome ? { kind: "done", outcome } : { kind: "pending", approval: a });
      }
    });
  }, []);

  const decide = async (decision: "approve" | "reject") => {
    if (!token.current) return;
    setBusy(true);
    const a = await decideApproval(token.current, decision);
    setBusy(false);
    if (a === "error") setState({ kind: "error" });
    else if (a === "invalid" || a === "closed") {
      setState({ kind: "done", outcome: a });
    } else setState({ kind: "done", outcome: outcomeOf(a) ?? "closed" });
  };

  return (
    <PageHero
      id="approve"
      title={copy.title}
      after={
        <div className="grid max-w-3xl grid-cols-1 gap-6 [overflow-wrap:anywhere]">
          {state.kind === "loading" ? (
            <p className={`${T.body} flex items-center gap-2`} aria-live="polite">
              <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />
              {copy.loading}
            </p>
          ) : state.kind === "pending" ? (
            <>
              <Terms approval={state.approval} />
              <p className={T.body}>{copy.note}</p>
              <div className="flex flex-wrap gap-3">
                <Hold
                  tone="approve"
                  label={copy.approve}
                  done={copy.sending}
                  yes={copy.confirm}
                  no={copy.back}
                  busy={busy}
                  onConfirm={() => void decide("approve")}
                />
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => decide("reject")}
                >
                  {copy.reject}
                </button>
              </div>
            </>
          ) : state.kind === "done" ? (
            <p className={T.lead} role="status">
              {copy.outcome[state.outcome]}
            </p>
          ) : (
            <p className={T.body} role="alert">
              {copy.error}
            </p>
          )}
          <div>
            <LinkButton href={copy.action.href} label={copy.action.label} />
          </div>
        </div>
      }
    />
  );
}
