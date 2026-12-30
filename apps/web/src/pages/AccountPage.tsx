import { account as copy } from "@baret/content";
import { LinkButton } from "@baret/web-ui/components/LinkButton";
import { T } from "@baret/web-ui/lib/type";
import { LoaderCircle } from "lucide-react";
import { type JSX, useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import {
  type AccountState,
  lastProvider,
  loadAccount,
  type Provider,
  rememberProvider,
  signedInWith,
  signInUrl,
  signOut,
} from "../account/api.js";
import { Dashboard } from "../account/Dashboard.js";
import { customer, track } from "../analytics/analytics.js";
import { HexField } from "../site/HexField.js";

/**
 * /account (TP.9, ADR-0018): the door to the dashboard, and the dashboard behind it
 * (account/Dashboard.tsx). Prerendered as the loading state; everything else happens in the
 * browser, from the API.
 */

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
    track("signed_in", { provider });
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

  // An answer that says neither (an error) changes nothing.
  useEffect(() => {
    if (state?.kind === "signedIn") customer(state.account.account.name);
    if (state?.kind === "signedOut") customer(null);
  }, [state]);

  if (state?.kind === "signedIn") {
    return (
      <Dashboard
        account={state.account}
        reload={reload}
        onSignOut={() => void signOut().then(reload)}
      />
    );
  }
  // Still asking who this is: a plain page, so an owner who comes back sees no door flash by.
  if (state === null) {
    return (
      <div className="console-wait">
        <h1 className="sr-only">{copy.title}</h1>
        <p className={`${T.body} flex items-center gap-2`} aria-live="polite">
          <Spinner />
          {copy.loading}
        </p>
      </div>
    );
  }
  // Everything but the dashboard itself: signing in, or why that is not possible.
  return (
    <section className="night page-top account-top" data-door="" aria-labelledby="account-title">
      <HexField clear="start" />
      <div className="wrap page-hero">
        <h1 id="account-title" className={T.h1Page}>
          {copy.title}
        </h1>
        <div className="mt-6">
          <SignInNotice />
          {state.kind === "signedOut" ? (
            <div className="grid max-w-[60ch] gap-6">
              <p className={T.lead}>{copy.signedOut.body}</p>
              <ProviderButtons providers={state.providers} />
              <p className={T.small}>
                {copy.notices.before}{" "}
                {[copy.notices.privacy, copy.notices.kvkk].map((l) => (
                  <Link key={l.href} to={l.href} className="mr-4 underline">
                    {l.label}
                  </Link>
                ))}
              </p>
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
      </div>
    </section>
  );
}
