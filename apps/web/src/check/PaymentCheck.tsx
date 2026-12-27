import { common, findings as findingCopy, home } from "@baret/content";
import { bodyOf, hasValues } from "@baret/web-ui/components/CheckBlocks";
import { fill } from "@baret/web-ui/lib/util";
import { type JSX, useEffect, useId, useRef, useState } from "react";
import {
  type Answer,
  ASSET,
  askBaret,
  fromUnits,
  NETWORK,
  type Payment,
  RECORDED,
  RECORDED_ON,
  SCENARIO_IDS,
  SCENARIOS,
  type ScenarioId,
  toUnits,
  validAddress,
} from "./payment.js";

/**
 * The first screen's working check: what the site asked for beside what the agent would sign,
 * and Baret's answer under them. It opens on a recorded answer (labelled with its day and
 * block), so the page reads without a request and when the API is down; a press asks the live
 * API. The signed side can be edited. No answer in time is shown as Blocked (fail-closed).
 */
const copy = home.check;

type State =
  | { kind: "recorded"; answer: Answer }
  | { kind: "edited" }
  | { kind: "running" }
  | { kind: "live"; answer: Answer; seconds: string }
  | { kind: "unreachable" };

const short = (address: string) =>
  validAddress(address) ? `${address.slice(0, 8)}…${address.slice(-6)}` : address;
const group = (block: string) => block.replace(/\B(?=(\d{3})+$)/g, ",");
const longDate = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(new Date(iso));

/** The finding's own title and sentence, with addresses cut and amounts in USDC. */
function sentence(f: Answer["findings"][number]): { title: string; body: string } {
  const entry = (findingCopy as Record<string, { title: string; body: string } | undefined>)[
    f.code
  ];
  if (!entry) return { title: f.code, body: "" };
  const { template, values } = bodyOf(entry, f);
  const shown = Object.fromEntries(
    Object.entries(values).map(([k, v]) => [
      k,
      f.code === "X402_AMOUNT_MISMATCH" ? `${fromUnits(v)} ${ASSET}` : short(v),
    ]),
  );
  return { title: entry.title, body: hasValues(template, shown) ? fill(template, shown) : "" };
}

function Verdict({ state }: { state: State }): JSX.Element {
  if (state.kind === "edited" || state.kind === "running") {
    return (
      <div className="verdict" data-verdict="none">
        <p className="verdict-word">{state.kind === "running" ? copy.running : copy.idle.title}</p>
        <div className="verdict-why">
          <p>{state.kind === "running" ? null : copy.idle.body}</p>
        </div>
      </div>
    );
  }
  if (state.kind === "unreachable") {
    return (
      <div className="verdict" data-verdict="blocked">
        <p className="verdict-word">{common.verdicts.blocked.label}</p>
        <div className="verdict-why">
          <p className="verdict-title">{copy.unreachable.title}</p>
          <p>{copy.unreachable.body}</p>
        </div>
      </div>
    );
  }
  const { answer } = state;
  // The finding that blocked leads; the API's order otherwise.
  const ordered = [...answer.findings].sort((a, b) => Number(b.blocking) - Number(a.blocking));
  const first = ordered[0];
  const why = first ? sentence(first) : copy.safe;
  const block = answer.block ? group(answer.block) : null;
  return (
    <div className="verdict" data-verdict={answer.decision}>
      <p className="verdict-word">{common.verdicts[answer.decision].label}</p>
      <div className="verdict-why">
        <p className="verdict-title">{why.title}</p>
        <p>
          {why.body}
          {ordered.length > 1 ? ` (${fill(copy.more, { count: String(ordered.length - 1) })})` : ""}
        </p>
        <p className="verdict-when">
          {state.kind === "recorded"
            ? fill(copy.recorded, { date: longDate(RECORDED_ON), block: block ?? "" })
            : fill(block ? copy.live : copy.liveNoBlock, {
                seconds: state.seconds,
                block: block ?? "",
              })}
        </p>
      </div>
    </div>
  );
}

export function PaymentCheck(): JSX.Element {
  const id = useId();
  const [scenario, setScenario] = useState<ScenarioId>("payee");
  const [signed, setSigned] = useState<Payment["signed"]>(SCENARIOS.payee.signed);
  const [state, setState] = useState<State>({ kind: "recorded", answer: RECORDED.payee });
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const { asked } = SCENARIOS[scenario];
  const payToOk = validAddress(signed.payTo);
  const amountOk = toUnits(signed.amount) !== null;
  const payToDiffers = signed.payTo.toLowerCase() !== asked.payTo.toLowerCase();
  const amountDiffers = toUnits(signed.amount) !== toUnits(asked.amount);

  const pick = (next: ScenarioId) => {
    running.current?.abort();
    setScenario(next);
    setSigned(SCENARIOS[next].signed);
    setState({ kind: "recorded", answer: RECORDED[next] });
  };
  const edit = (change: Partial<Payment["signed"]>) => {
    running.current?.abort();
    setSigned((s) => ({ ...s, ...change }));
    setState({ kind: "edited" });
  };
  const run = async () => {
    if (state.kind === "running" || !payToOk || !amountOk) return;
    const aborter = new AbortController();
    running.current = aborter;
    setState({ kind: "running" });
    const from = performance.now();
    const answer = await askBaret({ asked, signed }, aborter.signal);
    // A newer choice or edit took over: this answer is for a payment no longer shown.
    if (aborter.signal.aborted) return;
    const seconds = ((performance.now() - from) / 1000).toFixed(1);
    setState(answer ? { kind: "live", answer, seconds } : { kind: "unreachable" });
  };

  return (
    <section className="check" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="sr-only">
        {copy.title}
      </h2>
      <fieldset className="check-tabs">
        <legend className="sr-only">{copy.legend}</legend>
        {SCENARIO_IDS.map((s) => (
          <label key={s}>
            <input
              type="radio"
              name={`${id}-scenario`}
              checked={s === scenario}
              onChange={() => pick(s)}
            />
            <span>{copy.scenarios[s]}</span>
          </label>
        ))}
      </fieldset>

      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <table className="check-table">
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">{copy.columns.field}</span>
              </th>
              <th scope="col">{copy.columns.asked}</th>
              <th scope="col">{copy.columns.signed}</th>
            </tr>
          </thead>
          <tbody>
            <tr data-differs={payToDiffers || undefined}>
              <th scope="row">{copy.rows.payTo}</th>
              <td title={asked.payTo}>{short(asked.payTo)}</td>
              <td>
                <input
                  value={signed.payTo}
                  aria-label={copy.inputs.payTo}
                  aria-invalid={!payToOk || undefined}
                  aria-describedby={payToOk ? undefined : `${id}-bad`}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(e) => edit({ payTo: e.target.value.trim() })}
                />
              </td>
            </tr>
            <tr data-differs={amountDiffers || undefined}>
              <th scope="row">{copy.rows.amount}</th>
              <td>
                {asked.amount} {ASSET}
              </td>
              <td>
                <span className="check-amount">
                  <input
                    value={signed.amount}
                    inputMode="decimal"
                    aria-label={copy.inputs.amount}
                    aria-invalid={!amountOk || undefined}
                    aria-describedby={amountOk ? undefined : `${id}-bad`}
                    autoComplete="off"
                    onChange={(e) => edit({ amount: e.target.value })}
                  />
                  {ASSET}
                </span>
              </td>
            </tr>
            <tr>
              <th scope="row">{copy.rows.network}</th>
              <td>{NETWORK}</td>
              <td>{NETWORK}</td>
            </tr>
          </tbody>
        </table>

        <div aria-live="polite">
          <Verdict state={state} />
        </div>

        <div className="check-foot">
          <p id={`${id}-bad`} data-bad={!payToOk || !amountOk || undefined}>
            {!payToOk ? copy.invalid.payTo : !amountOk ? copy.invalid.amount : copy.edit}
          </p>
          <button
            type="submit"
            className="btn btn-ink"
            aria-disabled={state.kind === "running" || !payToOk || !amountOk}
          >
            {state.kind === "running"
              ? copy.running
              : state.kind === "live"
                ? copy.again
                : copy.run}
          </button>
        </div>
      </form>
    </section>
  );
}
