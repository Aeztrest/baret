import { common, findings as findingCopy, home } from "@baret/content";
import { bodyOf, hasValues } from "@baret/web-ui/components/CheckBlocks";
import { fill } from "@baret/web-ui/lib/util";
import { type JSX, useEffect, useId, useRef, useState } from "react";
import { Helmet } from "../site/Helmet.js";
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
 * The first screen's working check, as an object: a helmet that looks at a payment. The verdict
 * is in the visor; the slip under the brim holds what the site asked for beside what the agent
 * would sign, and the reason. The payments to choose from stand under it. It opens on a recorded answer (labelled with its day and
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

interface Shown {
  readonly verdict: Answer["decision"] | "none";
  readonly word: string;
  readonly title: string;
  readonly body: string;
  readonly when: string;
}

function shownOf(state: State): Shown {
  if (state.kind === "edited") {
    return { verdict: "none", word: copy.idle.title, title: copy.idle.body, body: "", when: "" };
  }
  if (state.kind === "running") {
    return { verdict: "none", word: copy.running, title: copy.asking, body: "", when: "" };
  }
  if (state.kind === "unreachable") {
    const { title, body } = copy.unreachable;
    return { verdict: "blocked", word: common.verdicts.blocked.label, title, body, when: "" };
  }
  const { answer } = state;
  // The finding that blocked leads; the API's order otherwise.
  const ordered = [...answer.findings].sort((a, b) => Number(b.blocking) - Number(a.blocking));
  const why = ordered[0] ? sentence(ordered[0]) : copy.safe;
  const more =
    ordered.length > 1 ? ` (${fill(copy.more, { count: String(ordered.length - 1) })})` : "";
  const block = answer.block ? group(answer.block) : "";
  return {
    verdict: answer.decision,
    word: common.verdicts[answer.decision].label,
    title: why.title,
    body: `${why.body}${more}`,
    when:
      state.kind === "recorded"
        ? fill(copy.recorded, { date: longDate(RECORDED_ON), block })
        : fill(block ? copy.live : copy.liveNoBlock, { seconds: state.seconds, block }),
  };
}

export function PaymentCheck(): JSX.Element {
  const id = useId();
  const [scenario, setScenario] = useState<ScenarioId>("payee");
  const [signed, setSigned] = useState<Payment["signed"]>(SCENARIOS.payee.signed);
  const [state, setState] = useState<State>({ kind: "recorded", answer: RECORDED.payee });
  const running = useRef<AbortController | null>(null);
  const slip = useRef<HTMLDivElement>(null);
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
    // The next payment comes out from under the brim.
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      slip.current?.animate([{ translate: "0 -72%" }, { translate: "0 0" }], {
        duration: 460,
        easing: "cubic-bezier(0.32, 0.72, 0, 1)",
      });
    }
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

  const shown = shownOf(state);
  const bad = !payToOk ? copy.invalid.payTo : !amountOk ? copy.invalid.amount : null;

  return (
    <>
      <section className="device" aria-labelledby={`${id}-title`}>
        <h2 id={`${id}-title`} className="sr-only">
          {copy.title}
        </h2>
        <Helmet>
          <p
            aria-live="polite"
            className="visor-word"
            data-verdict-light={shown.verdict}
            data-running={state.kind === "running" || undefined}
          >
            {shown.word}
          </p>
        </Helmet>

        <div className="slip-mouth">
          <div ref={slip} className="slip slip-paper">
            <form
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                void run();
              }}
            >
              <table>
                <caption>{fill(copy.slip, { network: NETWORK })}</caption>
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
                      <span className="slip-amount">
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
                </tbody>
              </table>

              <div className="slip-why" aria-live="polite">
                <p>
                  <strong>{shown.title}</strong> {shown.body}
                </p>
                <p className="slip-when">{shown.when}</p>
              </div>

              <div className="slip-foot">
                <button
                  type="submit"
                  className="btn btn-ink"
                  aria-disabled={state.kind === "running" || bad !== null}
                >
                  {state.kind === "running"
                    ? copy.running
                    : state.kind === "live"
                      ? copy.again
                      : copy.run}
                </button>
                <p id={`${id}-bad`} data-bad={bad ? "" : undefined}>
                  {bad ?? copy.edit}
                </p>
              </div>
            </form>
          </div>
        </div>
      </section>

      <fieldset className="payments">
        <legend className="sr-only">{copy.legend}</legend>
        {SCENARIO_IDS.map((s) => (
          <label key={s}>
            <input
              type="radio"
              name={`${id}-scenario`}
              checked={s === scenario}
              onChange={() => pick(s)}
            />
            <strong>{copy.scenarios[s].name}</strong>
            <span>{copy.scenarios[s].body}</span>
          </label>
        ))}
      </fieldset>
    </>
  );
}
