import { account as copy } from "@baret/content";
import { CopyButton } from "@baret/web-ui/components/CopyButton";
import { LinkButton } from "@baret/web-ui/components/LinkButton";
import { T } from "@baret/web-ui/lib/type";
import { LoaderCircle } from "lucide-react";
import { type FormEvent, type JSX, useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import {
  type AccountKey,
  type AccountState,
  askApprovalEmail,
  createKey,
  type EmailAsk,
  lastProvider,
  loadAccount,
  type Provider,
  rememberProvider,
  removeApprovalEmail,
  revokeKey,
  signedInWith,
  signInUrl,
  signOut,
} from "../account/api.js";
import { RulesPanel } from "../account/RulesPanel.js";
import { UsagePanel } from "../account/UsagePanel.js";
import { HexField } from "../site/HexField.js";
import { Hold } from "../site/Hold.js";
import { Segments } from "../site/Segments.js";

/**
 * /account (TP.9, ADR-0018): sign in with GitHub, create, list and revoke your own API keys,
 * see what they use and set the rules bound to them (TF.6, TB.3e).
 * Prerendered as the loading state; everything else happens in the browser, from the API.
 */
const CARD = "panel";
const BUTTON = "btn";
const VIEWS = ["keys", "usage", "rules", "approvals"] as const;
type View = (typeof VIEWS)[number];

const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
const day = (iso: string) => iso.slice(0, 10);

/** A small turning circle; still when the visitor asks for reduced motion. */
function Spinner(): JSX.Element {
  return <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />;
}

/**
 * One button per provider. A click starts a full navigation to the API, which redirects to
 * the provider: the clicked button turns into "Opening …" with a spinner and the others wait,
 * so a slow redirect never looks like nothing happened. Coming back with the browser's back
 * button (the page restored from its cache) clears that state.
 */
function ProviderButtons({ providers }: { providers: readonly Provider[] }): JSX.Element {
  const [pending, setPending] = useState<Provider | null>(null);
  const [last, setLast] = useState<Provider | null>(null);
  useEffect(() => {
    setLast(lastProvider());
    const restored = (e: PageTransitionEvent) => {
      if (e.persisted) setPending(null);
    };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);
  return (
    <div className="flex flex-wrap items-center gap-3">
      {/* Full navigations, not router links: the API answers with a redirect. */}
      {providers.map((p) => {
        const busy = pending === p;
        const waiting = pending !== null && !busy;
        return (
          <span key={p} className="inline-flex items-center gap-2">
            <a
              href={signInUrl(p)}
              onClick={(e) => {
                if (pending) {
                  e.preventDefault();
                  return;
                }
                setPending(p);
              }}
              aria-busy={busy || undefined}
              aria-disabled={waiting || undefined}
              className={`btn btn-door ${waiting ? "pointer-events-none opacity-60" : ""}`}
            >
              {busy ? <Spinner /> : null}
              {busy ? copy.signedOut.opening[p] : copy.signedOut.actions[p]}
            </a>
            {last === p && !busy ? (
              <span className={T.label}>{copy.signedOut.lastUsed}</span>
            ) : null}
          </span>
        );
      })}
    </div>
  );
}

/**
 * After a sign-in that worked, the API's callback adds `?signedin=<provider>`: kept in the
 * browser as "last used", then taken out of the address so a reload or a shared link does
 * not carry it.
 */
function useRememberSignIn(): void {
  useEffect(() => {
    const provider = signedInWith(window.location.search);
    if (!provider) return;
    rememberProvider(provider);
    const url = new URL(window.location.href);
    url.searchParams.delete("signedin");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, []);
}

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
  const [busy, setBusy] = useState(false);
  const revoke = async () => {
    setBusy(true);
    if (await revokeKey(k.id)) onRevoked();
    setBusy(false);
  };
  return (
    <li className="panel flex flex-wrap items-center justify-between gap-3">
      <div className="grid gap-1">
        <p className="font-semibold">
          {k.label} <code className="ml-2 text-sm font-normal">{k.prefix}…</code>
        </p>
        <p className={T.small}>
          {fill(copy.keys.plan, { plan: k.plan })} ·{" "}
          {k.revokedAt
            ? fill(copy.keys.revoked, { date: day(k.revokedAt) })
            : fill(copy.keys.created, { date: day(k.createdAt) })}
        </p>
      </div>
      {k.revokedAt ? null : (
        <Hold
          tone="danger"
          label={copy.keys.revoke}
          done={copy.keys.revoking}
          yes={copy.keys.confirm}
          no={copy.keys.cancel}
          busy={busy}
          onConfirm={() => void revoke()}
        />
      )}
    </li>
  );
}

/**
 * Where approval requests go (TB.24g-2). The address takes effect only through the link
 * Baret sends to it, so this form only asks for that link; the page shows the confirmed one.
 */
function ApprovalEmail({
  current,
  reload,
}: {
  current: string | null;
  reload: () => void;
}): JSX.Element {
  const c = copy.approvalEmail;
  const [editing, setEditing] = useState(current === null);
  const [email, setEmail] = useState("");
  const [answer, setAnswer] = useState<{ ask: EmailAsk; email: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const to = email.trim();
    const ask = await askApprovalEmail(to);
    setBusy(false);
    setAnswer({ ask, email: to });
    if (ask === "sent") setEmail("");
  };
  const remove = async () => {
    setBusy(true);
    if (await removeApprovalEmail()) {
      setEditing(true);
      reload();
    }
    setBusy(false);
  };

  return (
    <section className={`${CARD} grid gap-4`} aria-labelledby="approval-email-title">
      <h2 id="approval-email-title" className={`${T.h3} text-[color:var(--fg)]`}>
        {c.title}
      </h2>
      <p className={T.body}>{c.body}</p>
      <p className={`${T.body} text-[color:var(--fg)]`} data-testid="approval-email">
        {current ? fill(c.current, { email: current }) : c.none}
      </p>
      {current && !editing ? (
        <div className="flex flex-wrap gap-3">
          <button type="button" className={BUTTON} onClick={() => setEditing(true)}>
            {c.change}
          </button>
          <button type="button" className={BUTTON} disabled={busy} onClick={remove}>
            {c.remove}
          </button>
        </div>
      ) : (
        <form className="grid gap-4" onSubmit={submit}>
          <label className="field max-w-md">
            {c.label}
            <input
              type="email"
              autoComplete="email"
              value={email}
              maxLength={254}
              placeholder={c.placeholder}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <div>
            <button type="submit" className={BUTTON} disabled={busy || email.trim() === ""}>
              {c.action}
            </button>
          </div>
        </form>
      )}
      {answer ? (
        <p className={T.small} role={answer.ask === "sent" ? "status" : "alert"}>
          {fill(c[answer.ask], { email: answer.email })}
        </p>
      ) : null}
    </section>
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

  const [pickedId, setPickedId] = useState<string | null>(null);
  const liveKeys = keys.filter((k) => !k.revokedAt);
  const [view, setView] = useState<View>("keys");

  return (
    <div className="grid gap-8">
      <Segments
        label={copy.tabs.label}
        items={VIEWS.map((v) => ({ value: v, label: copy.tabs[v] }))}
        value={view}
        onChange={setView}
      />
      {/* Every view stays mounted, so an unsaved rule survives a look at another view. */}
      <div className="views">
        <section id="keys" hidden={view !== "keys"} aria-labelledby="keys-title">
          <h2 id="keys-title" className={T.h3Large}>
            {copy.keys.title}
          </h2>
          {fresh ? (
            <div
              className={`${CARD} my-5 grid gap-4 !border-2 !border-[color:var(--accent)]`}
              role="status"
            >
              <h3 className={T.h3}>{copy.created.title}</h3>
              <p className={T.body}>{copy.created.body}</p>
              <p className="break-all font-mono text-sm" data-testid="new-key">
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
          {keys.length === 0 ? <p className={`${T.body} mb-5`}>{copy.keys.empty}</p> : null}
          <ul className="mb-4 grid gap-3">
            {keys.map((k) => (
              <KeyRow key={k.id} k={k} onRevoked={reload} />
            ))}
          </ul>
          <form className={`${CARD} grid gap-4`} onSubmit={submit}>
            <h3 className={T.h3}>{copy.create.title}</h3>
            {live >= maxKeys ? (
              <p className={T.body}>{fill(copy.create.limit, { max: maxKeys })}</p>
            ) : (
              <div className="flex flex-wrap items-end gap-3">
                <label className="field min-w-0 flex-[1_1_16rem]">
                  {copy.create.label}
                  <input
                    value={label}
                    maxLength={60}
                    placeholder={copy.create.placeholder}
                    onChange={(e) => setLabel(e.target.value)}
                  />
                </label>
                <button
                  type="submit"
                  className="btn btn-ink"
                  disabled={busy || label.trim() === ""}
                >
                  {copy.create.action}
                </button>
              </div>
            )}
            {problem ? (
              <p className={T.small} role="alert">
                {problem === "limit"
                  ? fill(copy.create.limit, { max: maxKeys })
                  : copy.create.failed}
              </p>
            ) : null}
            <p className={T.small}>
              {copy.howTo.body}{" "}
              <Link to={copy.howTo.action.href} className="font-semibold underline">
                {copy.howTo.action.label}
              </Link>
            </p>
          </form>
        </section>

        <section id="usage" hidden={view !== "usage"} aria-labelledby="usage-title">
          <h2 id="usage-title" className={T.h3Large}>
            {copy.usage.title}
          </h2>
          <ForKey
            keys={liveKeys}
            id={pickedId}
            onPick={setPickedId}
            render={(k) => <UsagePanel key={k.id} k={k} />}
          />
        </section>

        <section id="rules" hidden={view !== "rules"} aria-labelledby="rules-title">
          <h2 id="rules-title" className={T.h3Large}>
            {copy.tabs.rules}
          </h2>
          <p className={`${T.body} max-w-[68ch]`}>{copy.rules.body}</p>
          <ForKey
            keys={liveKeys}
            id={pickedId}
            onPick={setPickedId}
            render={(k) => <RulesPanel key={k.id} keyId={k.id} />}
          />
        </section>

        <section id="approvals" hidden={view !== "approvals"} aria-label={copy.tabs.approvals}>
          <ApprovalEmail current={account.approvalEmail} reload={reload} />
        </section>
      </div>
    </div>
  );
}

/** A panel about one live key, with a picker when there is more than one. */
function ForKey({
  keys,
  id,
  onPick,
  render,
}: {
  keys: readonly AccountKey[];
  /** The picked key, shared by the usage and the rules panels. */
  id: string | null;
  onPick: (id: string) => void;
  render: (k: AccountKey) => JSX.Element;
}): JSX.Element {
  const picked = keys.find((k) => k.id === id) ?? keys[0];
  if (!picked) return <p className={T.body}>{copy.needKey}</p>;
  return (
    <div className="mt-5 grid gap-6">
      {keys.length > 1 ? (
        <label className="field max-w-sm">
          {copy.pickKey}
          <select value={picked.id} onChange={(e) => onPick(e.target.value)}>
            {keys.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label} ({k.prefix})
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {render(picked)}
    </div>
  );
}

export function Component(): JSX.Element {
  useRememberSignIn();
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

  // Everything but the dashboard itself: signing in, or why that is not possible.
  const door =
    state?.kind === "signedIn" ? null : (
      <>
        <SignInNotice />
        {state === null ? (
          <p className={`${T.body} flex items-center gap-2`} aria-live="polite">
            <Spinner />
            {copy.loading}
          </p>
        ) : state.kind === "signedOut" ? (
          <div className="grid max-w-[60ch] gap-6">
            <p className={T.lead}>{copy.signedOut.body}</p>
            <ProviderButtons providers={state.providers} />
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
      </>
    );

  return (
    <>
      <section
        className="night page-top account-top"
        data-door={state?.kind === "signedIn" ? undefined : ""}
        aria-labelledby="account-title"
      >
        <HexField clear="start" />
        <div className="wrap page-hero">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h1 id="account-title" className={T.h1Page}>
              {copy.title}
            </h1>
            {state?.kind === "signedIn" ? (
              <div className="flex flex-wrap items-center gap-4">
                <p className={T.small}>
                  {fill(copy.signedIn, { name: state.account.account.name })}
                </p>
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
            ) : null}
          </div>
          {state?.kind === "signedIn" ? null : <div className="mt-6">{door}</div>}
        </div>
      </section>
      {state?.kind === "signedIn" ? (
        <div className="wrap py-10">
          <SignInNotice />
          <SignedIn state={state} reload={reload} />
          <p className={`${T.small} mt-10`}>{copy.notice}</p>
        </div>
      ) : null}
    </>
  );
}
