import { account as copy } from "@baret/content";
import { CopyButton } from "@baret/web-ui/components/CopyButton";
import { LinkButton } from "@baret/web-ui/components/LinkButton";
import { Section, titleIdOf } from "@baret/web-ui/components/Section";
import { T } from "@baret/web-ui/lib/type";
import { LoaderCircle } from "lucide-react";
import { type FormEvent, type JSX, useCallback, useEffect, useRef, useState } from "react";
import {
  type AccountKey,
  type AccountState,
  askApprovalEmail,
  createKey,
  type EmailAsk,
  lastProvider,
  loadAccount,
  monthUsage,
  type Provider,
  rememberProvider,
  removeApprovalEmail,
  revokeKey,
  signedInWith,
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
              className={`${BUTTON} inline-flex items-center gap-2 ${waiting ? "pointer-events-none opacity-60" : ""}`}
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
          <label className="grid gap-1">
            <span className={T.label}>{c.label}</span>
            <input
              className={FIELD}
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

      <ApprovalEmail current={account.approvalEmail} reload={reload} />

      <div className="flex flex-wrap items-center gap-4">
        <p className={T.body}>{copy.howTo.body}</p>
        <LinkButton href={copy.howTo.action.href} label={copy.howTo.action.label} />
      </div>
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

  return (
    <Section id="account">
      <div className="max-w-3xl">
        <h1 id={titleIdOf("account")} className={`${T.h2} mb-8 text-[color:var(--fg)]`}>
          {copy.title}
        </h1>
        <SignInNotice />
        {state === null ? (
          <p className={`${T.body} flex items-center gap-2`} aria-live="polite">
            <Spinner />
            {copy.loading}
          </p>
        ) : state.kind === "signedIn" ? (
          <SignedIn state={state} reload={reload} />
        ) : state.kind === "signedOut" ? (
          <div className="grid gap-6">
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
      </div>
    </Section>
  );
}
