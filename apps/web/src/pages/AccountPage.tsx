import { account as copy } from "@baret/content";
import { CopyButton } from "@baret/web-ui/components/CopyButton";
import { LinkButton } from "@baret/web-ui/components/LinkButton";
import { Section, titleIdOf } from "@baret/web-ui/components/Section";
import { T } from "@baret/web-ui/lib/type";
import { type FormEvent, type JSX, useCallback, useEffect, useRef, useState } from "react";
import {
  type AccountKey,
  type AccountState,
  createKey,
  loadAccount,
  monthUsage,
  revokeKey,
  signInUrl,
  signOut,
} from "../account/api.js";

/**
 * /account (TP.9, ADR-0018): sign in with GitHub, create, list and revoke your own API keys.
 * Prerendered as the loading state; everything else happens in the browser, from the API.
 */
const CARD = "border border-[color:var(--rule)] p-5";
const FIELD =
  "w-full border border-[color:var(--rule)] bg-transparent px-3 py-2 font-mono text-sm text-[color:var(--fg)]";
const BUTTON =
  "border border-[color:var(--fg)] px-4 py-2 font-mono text-sm uppercase text-[color:var(--fg)] disabled:opacity-60";

const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
const day = (iso: string) => iso.slice(0, 10);

function SignInNotice(): JSX.Element | null {
  const [reason, setReason] = useState<keyof typeof copy.signinFailed | null>(null);
  useEffect(() => {
    const r = new URLSearchParams(window.location.search).get("signin");
    if (r === "state" || r === "provider" || r === "store") setReason(r);
  }, []);
  return reason ? (
    <p className={`${T.body} mb-6 text-[color:var(--fg)]`} role="alert">
      {copy.signinFailed[reason]}
    </p>
  ) : null;
}

function KeyRow({ k, onRevoked }: { k: AccountKey; onRevoked: () => void }): JSX.Element {
  const [used, setUsed] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (k.revokedAt) return;
    const aborter = new AbortController();
    void monthUsage(k.id, aborter.signal).then((n) => {
      if (!aborter.signal.aborted) setUsed(n);
    });
    return () => aborter.abort();
  }, [k.id, k.revokedAt]);
  const revoke = async () => {
    setBusy(true);
    if (await revokeKey(k.id)) onRevoked();
    setBusy(false);
    setConfirming(false);
  };
  return (
    <li className={`${CARD} grid gap-2 md:grid-cols-[1fr_auto] md:items-center`}>
      <div className="grid gap-1">
        <p className="font-mono text-sm text-[color:var(--fg)]">
          {k.prefix}… <span className={T.label}>{k.label}</span>
        </p>
        <p className={T.small}>
          {fill(copy.keys.plan, { plan: k.plan })} ·{" "}
          {k.revokedAt
            ? fill(copy.keys.revoked, { date: day(k.revokedAt) })
            : fill(copy.keys.created, { date: day(k.createdAt) })}
          {used !== null ? ` · ${fill(copy.keys.month, { used })}` : ""}
        </p>
      </div>
      {k.revokedAt ? null : confirming ? (
        <div className="flex gap-2">
          <button type="button" className={BUTTON} disabled={busy} onClick={revoke}>
            {copy.keys.confirm}
          </button>
          <button type="button" className={BUTTON} onClick={() => setConfirming(false)}>
            {copy.keys.cancel}
          </button>
        </div>
      ) : (
        <button type="button" className={BUTTON} onClick={() => setConfirming(true)}>
          {copy.keys.revoke}
        </button>
      )}
    </li>
  );
}

function SignedIn({
  state,
  reload,
}: {
  state: Extract<AccountState, { kind: "signedIn" }>;
  reload: () => void;
}): JSX.Element {
  const { account, keys, maxKeys } = state.account;
  const [label, setLabel] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const [problem, setProblem] = useState<"limit" | "failed" | null>(null);
  const [busy, setBusy] = useState(false);
  const live = keys.filter((k) => !k.revokedAt).length;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    const made = await createKey(label.trim());
    setBusy(false);
    if (made.ok) {
      setFresh(made.key);
      setLabel("");
      reload();
    } else {
      setProblem(made.limit ? "limit" : "failed");
    }
  };

  return (
    <div className="grid gap-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className={T.body}>{fill(copy.signedIn, { name: account.name })}</p>
        <button
          type="button"
          className={BUTTON}
          onClick={async () => {
            await signOut();
            reload();
          }}
        >
          {copy.signOut}
        </button>
      </div>

      {fresh ? (
        <div className={`${CARD} grid gap-4 border-[color:var(--accent)]`} role="status">
          <h2 className={`${T.h3} text-[color:var(--fg)]`}>{copy.created.title}</h2>
          <p className={T.body}>{copy.created.body}</p>
          <p className="break-all font-mono text-sm text-[color:var(--fg)]" data-testid="new-key">
            {fresh}
          </p>
          <div className="flex flex-wrap gap-3">
            <CopyButton
              text={fresh}
              label={copy.created.copy.label}
              done={copy.created.copy.done}
            />
            <button type="button" className={BUTTON} onClick={() => setFresh(null)}>
              {copy.created.dismiss}
            </button>
          </div>
        </div>
      ) : null}

      <form className={`${CARD} grid gap-4`} onSubmit={submit}>
        <h2 className={`${T.h3} text-[color:var(--fg)]`}>{copy.create.title}</h2>
        {live >= maxKeys ? (
          <p className={T.body}>{fill(copy.create.limit, { max: maxKeys })}</p>
        ) : (
          <>
            <label className="grid gap-1">
              <span className={T.label}>{copy.create.label}</span>
              <input
                className={FIELD}
                value={label}
                maxLength={60}
                placeholder={copy.create.placeholder}
                onChange={(e) => setLabel(e.target.value)}
              />
            </label>
            <div>
              <button type="submit" className={BUTTON} disabled={busy || label.trim() === ""}>
                {copy.create.action}
              </button>
            </div>
          </>
        )}
        {problem ? (
          <p className={T.small} role="alert">
            {problem === "limit" ? fill(copy.create.limit, { max: maxKeys }) : copy.create.failed}
          </p>
        ) : null}
      </form>

      <div className="grid gap-4">
        <h2 className={`${T.h3} text-[color:var(--fg)]`}>{copy.keys.title}</h2>
        {keys.length === 0 ? <p className={T.body}>{copy.keys.empty}</p> : null}
        <ul className="grid gap-3">
          {keys.map((k) => (
            <KeyRow key={k.id} k={k} onRevoked={reload} />
          ))}
        </ul>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <p className={T.body}>{copy.howTo.body}</p>
        <LinkButton href={copy.howTo.action.href} label={copy.howTo.action.label} />
      </div>
    </div>
  );
}

export function Component(): JSX.Element {
  const [state, setState] = useState<AccountState | null>(null);
  // One load at a time; a load still running when the page goes (or a newer load starts) is
  // aborted and its answer dropped, so nothing updates a page that is gone.
  const current = useRef<AbortController | null>(null);
  const reload = useCallback(() => {
    current.current?.abort();
    const next = new AbortController();
    current.current = next;
    void loadAccount(next.signal).then((answer) => {
      if (!next.signal.aborted) setState(answer);
    });
  }, []);
  useEffect(() => {
    reload();
    return () => current.current?.abort();
  }, [reload]);

  return (
    <Section id="account">
      <div className="max-w-3xl">
        <h1 id={titleIdOf("account")} className={`${T.h2} mb-8 text-[color:var(--fg)]`}>
          {copy.title}
        </h1>
        <SignInNotice />
        {state === null ? (
          <p className={T.body} aria-live="polite">
            {copy.loading}
          </p>
        ) : state.kind === "signedIn" ? (
          <SignedIn state={state} reload={reload} />
        ) : state.kind === "signedOut" ? (
          <div className="grid gap-6">
            <p className={T.lead}>{copy.signedOut.body}</p>
            <div className="flex flex-wrap gap-3">
              {/* Full navigations, not router links: the API answers with a redirect. */}
              {state.providers.map((p) => (
                <a key={p} href={signInUrl(p)} className={`${BUTTON} inline-block`}>
                  {copy.signedOut.actions[p]}
                </a>
              ))}
            </div>
          </div>
        ) : state.kind === "unavailable" ? (
          <div className="grid gap-6">
            <p className={T.lead}>{copy.unavailable.body}</p>
            <div>
              <LinkButton
                href={copy.unavailable.action.href}
                label={copy.unavailable.action.label}
                variant="primary"
                newTab
              />
            </div>
          </div>
        ) : (
          <p className={T.body} role="alert">
            {copy.error}
          </p>
        )}
        <p className={`${T.small} mt-10`}>{copy.notice}</p>
      </div>
    </Section>
  );
}
