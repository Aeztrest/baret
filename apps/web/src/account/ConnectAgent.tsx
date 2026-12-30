import { account, common } from "@baret/content";
import { CopyButton } from "@baret/web-ui/components/CopyButton";
import { T } from "@baret/web-ui/lib/type";
import { fill } from "@baret/web-ui/lib/util";
import { type FormEvent, type JSX, useState } from "react";
import { Link } from "react-router";
import { track } from "../analytics/analytics.js";
import { sampleRequest } from "../docs/samples.js";
import { type AccountKey, type Agent, acceptTerms, createKey } from "./api.js";

/** Connecting an agent: one key, shown once, then the page waits for its first check. */
export interface FreshKey {
  readonly secret: string;
  readonly row: AccountKey;
}

/** The notice read and the terms accepted, neither ticked in advance; then the form for a key. */
export function AcceptTerms({
  version,
  again,
  onDone,
}: {
  version: string;
  /** The account has keys, so it accepted or predates an earlier text. */
  again: boolean;
  onDone: () => void;
}): JSX.Element {
  const copy = account.accept;
  const [read, setRead] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFailed(false);
    const answer = await acceptTerms(version);
    setBusy(false);
    if (answer === "failed") return setFailed(true);
    // New texts: what was ticked was for the old ones.
    if (answer === "changed") {
      setRead(false);
      setAgreed(false);
    }
    onDone();
  };
  const box = (text: typeof copy.notice | typeof copy.terms, on: boolean, set: typeof setRead) => (
    <label className="flex items-start gap-3">
      <input
        type="checkbox"
        className="mt-1 size-4 shrink-0 accent-[color:var(--accent)]"
        checked={on}
        onChange={(e) => set(e.target.checked)}
      />
      <span className={T.body}>
        {text.before}{" "}
        <a href={text.href} target="_blank" rel="noopener" className="font-semibold underline">
          {text.label}
          <span className="sr-only"> {common.nav.newTab}</span>
        </a>
      </span>
    </label>
  );
  return (
    <form className="panel grid gap-4" onSubmit={submit}>
      <h2 className={T.h3}>{copy.title}</h2>
      {again ? <p className={T.body}>{copy.changed}</p> : null}
      {box(copy.notice, read, setRead)}
      {box(copy.terms, agreed, setAgreed)}
      <div>
        <button type="submit" className="btn btn-ink" disabled={busy || !read || !agreed}>
          {copy.action}
        </button>
      </div>
      {failed ? (
        <p className={T.small} role="alert">
          {copy.failed}
        </p>
      ) : null}
    </form>
  );
}

export function ConnectForm({
  live,
  max,
  onCreated,
}: {
  live: number;
  max: number;
  onCreated: (key: FreshKey) => void;
}): JSX.Element {
  const copy = account.create;
  const [label, setLabel] = useState("");
  const [problem, setProblem] = useState<"limit" | "failed" | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    const made = await createKey(label.trim());
    setBusy(false);
    if (made.ok) {
      setLabel("");
      track("api_key_created");
      onCreated({ secret: made.key, row: made.row });
    } else {
      setProblem(made.limit ? "limit" : "failed");
    }
  };
  return (
    <form className="panel grid gap-4" onSubmit={submit}>
      <h2 className={T.h3}>{copy.form}</h2>
      {live >= max ? (
        <p className={T.body}>{fill(copy.limit, { max: String(max) })}</p>
      ) : (
        <>
          <p className={T.body}>{copy.body}</p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="field min-w-0 flex-[1_1_16rem]">
              {copy.label}
              <input
                value={label}
                maxLength={60}
                autoComplete="off"
                placeholder={copy.placeholder}
                onChange={(e) => setLabel(e.target.value)}
              />
            </label>
            <button type="submit" className="btn btn-ink" disabled={busy || label.trim() === ""}>
              {copy.action}
            </button>
          </div>
        </>
      )}
      {problem ? (
        <p className={T.small} role="alert">
          {problem === "limit" ? fill(copy.limit, { max: String(max) }) : copy.failed}
        </p>
      ) : null}
      <p className={T.small}>
        {account.howTo.body}{" "}
        <Link to={account.howTo.action.href} className="font-semibold underline">
          {account.howTo.action.label}
        </Link>
      </p>
    </form>
  );
}

export function NewKey({
  fresh,
  agent,
  paused,
  rules,
  onClose,
}: {
  fresh: FreshKey;
  /** What the overview says of it: a check means it is connected. */
  agent: Agent | undefined;
  paused: boolean;
  /** Where its limits are set. */
  rules: { search: string };
  onClose: () => void;
}): JSX.Element {
  const copy = account.created;
  const connected = (agent?.checks30d ?? 0) > 0;
  const request = sampleRequest.replace("$BARET_API_KEY", fresh.secret);
  return (
    <section
      data-secret=""
      className="panel grid gap-4 !border-2 !border-[color:var(--accent)]"
      aria-labelledby="new-key-title"
    >
      <h2 id="new-key-title" className={T.h3}>
        {fill(copy.title, { agent: fresh.row.label })}
      </h2>
      <p className={T.body}>{copy.body}</p>
      <p className="break-all font-mono text-sm" data-testid="new-key">
        {fresh.secret}
      </p>
      <div>
        <CopyButton text={fresh.secret} label={copy.copy.label} done={copy.copy.done} />
      </div>
      <p className={T.body}>{copy.next}</p>
      <pre
        className="max-h-48 min-w-0 overflow-auto rounded-[14px] bg-[color:var(--ground-deep)] p-4 font-mono text-[0.8125rem]"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling box must be reachable by keyboard.
        tabIndex={0}
      >
        {request}
      </pre>
      <div>
        <CopyButton text={request} label={copy.sample.label} done={copy.sample.done} />
      </div>
      <p className="font-semibold" role="status">
        {connected ? copy.connected : paused ? copy.waitingPaused : copy.waiting}
      </p>
      <div className="flex flex-wrap gap-3">
        <Link to={rules} className="btn btn-ink">
          {copy.rules}
        </Link>
        <button type="button" className="btn" onClick={onClose}>
          {copy.dismiss}
        </button>
      </div>
    </section>
  );
}
