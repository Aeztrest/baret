import { account, pricing } from "@baret/content";
import { fill } from "@baret/web-ui/lib/util";
import { type JSX, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { track } from "../analytics/analytics.js";
import {
  type Account,
  type Billing,
  type BillingFailure,
  billingPortal,
  changePlan,
  keepPlan,
  type PlanChange,
  previewPlan,
  startCheckout,
} from "./api.js";
import { Card } from "./Card.js";
import { openCheckout } from "./paddle.js";

/**
 * The account's plan (TP.10): what it is, and where it can be bought here, changed or ended.
 * The plan on the page is always the API's; a finished payment only makes the page ask again.
 */
const copy = account.billing;
const number = new Intl.NumberFormat("en-US");
const ASK_AGAIN_MS = 2_000;
const TRIES = 30;

const planOf = (id: string) => pricing.plans.find((p) => p.id === id);
export const nameOf = (id: string) => planOf(id)?.name ?? id;

export function moneyText(change: PlanChange): string {
  const format = new Intl.NumberFormat("en-US", { style: "currency", currency: change.currency });
  // Paddle counts in the smallest unit, and not every currency has cents.
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(Number(change.amount) / 10 ** digits);
}

const paid = (s: Billing["subscription"]) =>
  s !== null && (s.status === "active" || s.status === "trialing" || s.status === "past_due");

export function PlanCard({
  plan,
  billing,
  acceptedTerms,
  reload,
}: {
  plan: Account["plan"];
  billing: Billing | null;
  acceptedTerms: boolean;
  reload: () => void;
}): JSX.Element | null {
  const [params] = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<BillingFailure | null>(null);
  const [asking, setAsking] = useState<{ plan: string; change: PlanChange | null } | null>(null);
  /** What the owner just did, until the API's answer shows it. */
  const [awaited, setAwaited] = useState<{ plan: string } | "kept" | null>(null);
  const [slow, setSlow] = useState(false);
  const buying = useRef<string | null>(null);

  const sub = billing?.subscription ?? null;
  const running = paid(sub);
  const arrived =
    awaited === "kept" ? sub?.endsAt === null : awaited !== null && plan?.name === awaited.plan;

  useEffect(() => {
    if (awaited === null) return;
    if (arrived) {
      setAwaited(null);
      setSlow(false);
      return;
    }
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      if (tries > TRIES) {
        clearInterval(timer);
        setSlow(true);
      } else reload();
    }, ASK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [awaited, arrived, reload]);

  const heard = (name: string) => {
    if (name !== "checkout.completed") return;
    const bought = buying.current;
    if (bought) {
      track("subscribed", { plan: bought });
      setAwaited({ plan: bought });
    } else reload();
  };

  // A payment link from Paddle's e-mails opens here, with its transaction in the address.
  const linked = billing !== null && params.has("_ptxn");
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per visit, not per render
  useEffect(() => {
    if (linked && billing) openCheckout(billing, null, heard).catch(() => setFailed("failed"));
  }, [linked]);

  if (!plan) return null;
  const act = async (work: () => Promise<BillingFailure | null>) => {
    setBusy(true);
    setFailed(null);
    setFailed(await work());
    setBusy(false);
  };
  const buy = (id: string) =>
    act(async () => {
      if (!billing) return "failed";
      const made = await startCheckout(id);
      if (!made.ok) return made.why;
      buying.current = id;
      try {
        await openCheckout(billing, made.value, heard);
        return null;
      } catch {
        return "blocked";
      }
    });
  const ask = (id: string) =>
    act(async () => {
      const answer = await previewPlan(id);
      if (!answer.ok) return answer.why;
      setAsking({ plan: id, change: answer.value });
      return null;
    });
  const change = (id: string) =>
    act(async () => {
      const answer = await changePlan(id);
      if (!answer.ok) return answer.why;
      setAsking(null);
      setAwaited({ plan: id });
      return null;
    });
  const keep = () =>
    act(async () => {
      const answer = await keepPlan();
      if (!answer.ok) return answer.why;
      setAwaited("kept");
      return null;
    });
  const portal = () =>
    act(async () => {
      const answer = await billingPortal();
      if (!answer.ok) return answer.why;
      window.location.assign(answer.value);
      return null;
    });

  const day = (iso: string) => iso.slice(0, 10);
  const locked = busy || awaited !== null;
  const canChange = !running || (sub?.status !== "past_due" && !sub?.endsAt);
  return (
    <Card
      id="plan-title"
      title={copy.title}
      {...(billing?.environment === "sandbox" ? { note: copy.sandbox } : {})}
      action={
        sub ? (
          <button type="button" className="btn" disabled={locked} onClick={portal}>
            {copy.portal}
          </button>
        ) : undefined
      }
    >
      <div className="stack">
        <p data-testid="plan">
          {plan.monthlyChecks
            ? fill(copy.current, {
                plan: nameOf(plan.name),
                count: number.format(plan.monthlyChecks),
              })
            : fill(copy.unlimited, { plan: nameOf(plan.name) })}{" "}
          {running && sub?.renewsAt && !sub.endsAt && sub.status !== "past_due"
            ? fill(copy.renews, { date: day(sub.renewsAt) })
            : null}
        </p>
        {running && sub?.status === "past_due" ? <p role="alert">{copy.pastDue}</p> : null}
        {running && sub?.endsAt ? (
          <div className="flex flex-wrap items-center gap-3">
            <p>{fill(copy.ends, { date: day(sub.endsAt) })}</p>
            <button type="button" className="btn" disabled={locked} onClick={keep}>
              {copy.keep}
            </button>
          </div>
        ) : null}
        {billing && canChange && !acceptedTerms ? <p>{copy.terms}</p> : null}
        {billing && canChange && acceptedTerms ? (
          <table className="data">
            <thead>
              <tr>
                <th scope="col">{copy.columns.plan}</th>
                <th scope="col">{copy.columns.limits}</th>
                <th scope="col">{copy.columns.price}</th>
                <th scope="col">
                  <span className="sr-only">{copy.columns.action}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {billing.plans.map((id) => (
                <tr key={id}>
                  <th scope="row">{nameOf(id)}</th>
                  <td data-label={copy.columns.limits}>{planOf(id)?.items.join(", ")}</td>
                  <td data-label={copy.columns.price}>
                    {planOf(id)?.price} {pricing.month}
                  </td>
                  <td>
                    {plan.name === id ? (
                      copy.yours
                    ) : (
                      <button
                        type="button"
                        className="btn"
                        disabled={locked}
                        onClick={() => (running ? ask(id) : buy(id))}
                      >
                        {fill(running ? copy.change : copy.buy, { plan: nameOf(id) })}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        {asking ? (
          <fieldset className="stack" aria-label={copy.confirmTitle}>
            <p>
              {asking.change
                ? fill(copy[asking.change.action], { amount: moneyText(asking.change) })
                : copy.nothing}{" "}
              {fill(copy.later, {
                plan: nameOf(asking.plan),
                price: planOf(asking.plan)?.price ?? "",
              })}
            </p>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                className="btn btn-primary"
                disabled={locked}
                onClick={() => change(asking.plan)}
              >
                {copy.confirm}
              </button>
              <button
                type="button"
                className="btn"
                disabled={locked}
                onClick={() => setAsking(null)}
              >
                {copy.cancel}
              </button>
            </div>
          </fieldset>
        ) : null}
        {awaited && !arrived ? <p role="status">{slow ? copy.slow : copy.waiting}</p> : null}
        {failed ? <p role="alert">{copy.failures[failed]}</p> : null}
        {billing ? <p className="tile-note">{copy.seller}</p> : null}
      </div>
    </Card>
  );
}
