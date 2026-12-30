import { common, home } from "@baret/content";
import { Tag } from "@baret/ui/primitives/Tag";
import { useEffect, useRef, useState } from "react";
import {
  Link,
  ScrollRestoration,
  useLocation,
  useMatches,
  useOutlet,
  useRouteError,
} from "react-router";
import { useAnalytics } from "../analytics/analytics.js";
import { CookieConsent } from "../consent/CookieConsent.js";
import { routes } from "../routes.js";
import { isAppPath, SITE_HOST } from "../site/hosts.js";
import { AppFooter, AppHeader } from "./AppChrome.js";
import { ROW } from "./nav.js";
import { SiteFooter } from "./SiteFooter.js";
import { SiteHeader } from "./SiteHeader.js";

/**
 * The marketing chrome: the bar (SiteHeader) and a three-column footer; the customer's pages
 * have their own, plainer one (AppChrome).
 *
 * The document title comes from the registry. React 19 hoists a <title>
 * rendered anywhere in the tree into the head, so there is no effect to run
 * and no cleanup to get wrong. The description works the same way, and
 * index.html carries neither, so the head holds exactly one of each. (The
 * static head that index.html ships for link-preview bots is removed in
 * main.tsx before React renders.)
 *
 * ScrollRestoration restores the position on back/forward and starts a new
 * page at the top. A new document load (a typed URL, an outside link) first
 * drops the saved position of the tab's first entry, so it opens at the top
 * too (forgetFreshLoadScroll). A hash in the URL scrolls to its target, which lands
 * under the bar through the --scroll-offset that bar.css sets.
 */

/**
 * React Router keys the first entry of every document "default", so a fresh
 * load in a tab that visited the site would jump to the old page's position.
 * Runs once at module load, before ScrollRestoration reads the store; a
 * reload or a back/forward load keeps it.
 */
const SCROLL_STORE = "react-router-scroll-positions";
function forgetFreshLoadScroll(): void {
  if (typeof window === "undefined") return;
  try {
    const nav = performance.getEntriesByType("navigation")[0] as
      | PerformanceNavigationTiming
      | undefined;
    if (nav?.type !== "navigate") return;
    const saved = JSON.parse(sessionStorage.getItem(SCROLL_STORE) ?? "{}") as Record<
      string,
      number
    >;
    if (!("default" in saved)) return;
    delete saved.default;
    sessionStorage.setItem(SCROLL_STORE, JSON.stringify(saved));
  } catch {
    // Storage blocked: nothing was saved, so nothing can be restored.
  }
}
forgetFreshLoadScroll();

/** Moves focus to the page's main region without scrolling. */
function focusMain(): void {
  document.getElementById("main")?.focus({ preventScroll: true });
}

/** The page's own description, from the deepest route handle that has one (router.tsx). */
function useHandleDescription(): string | undefined {
  return useMatches()
    .map((m) => (m.handle as { description?: string } | undefined)?.description)
    .findLast((d) => d);
}

/** The head for the current URL: the registry's, with the page's own description if it has one. */
function usePageHead() {
  const head = headFor(useLocation().pathname);
  return { ...head, description: useHandleDescription() ?? head.description };
}

export function Component() {
  return (
    <>
      <ScrollRestoration />
      <RouteAnnouncer />
      <Chrome />
    </>
  );
}

/**
 * After a client-side navigation, focus moves to the new page's main region
 * (without scrolling, so ScrollRestoration keeps its position) and the page
 * title is read out through a polite live region. The region is mounted
 * once and stays empty on the first load, where the
 * browser announces the document itself. A hash-only change keeps focus
 * where the hash put it.
 */
function RouteAnnouncer() {
  const { pathname } = useLocation();
  const { title } = usePageHead();
  const [message, setMessage] = useState("");
  // The last path handled, not a one-shot flag: StrictMode runs the effect
  // twice on mount, and a flag would let the second run steal focus on load.
  const last = useRef(pathname);

  // biome-ignore lint/correctness/useExhaustiveDependencies: path changes only; the title follows the path
  useEffect(() => {
    if (last.current === pathname) return;
    last.current = pathname;
    focusMain();
    setMessage(title);
  }, [pathname]);

  return (
    <div aria-live="polite" aria-atomic="true" className="sr-only">
      {message}
    </div>
  );
}

function Chrome() {
  const { path: pathname, title, description, noindex } = usePageHead();
  // Null while a lazy page loads on first visit: this layout is also the
  // route's HydrateFallback (router.tsx), so the header paints at once and
  // the footer waits for the page instead of jumping down when it lands.
  const outlet = useOutlet();
  const inApp = isAppPath(pathname);
  useAnalytics();

  return (
    <div className="flex min-h-dvh flex-col">
      <title>{title}</title>
      <meta name="description" content={description} />
      {/* An unknown URL answers 200 on a static host: keep the soft 404 out of search. Every
          other page names its own address, which a phone's share button also reads. */}
      {noindex ? (
        <meta name="robots" content="noindex" />
      ) : (
        <link rel="canonical" href={`https://${SITE_HOST}${pathname}`} />
      )}
      <SkipLink />
      <CookieConsent />
      {inApp ? <AppHeader /> : <SiteHeader pathname={pathname} />}
      <main id="main" tabIndex={-1} className="flex-1 focus:outline-none">
        {outlet}
      </main>
      {outlet ? inApp ? <AppFooter /> : <SiteFooter /> : null}
    </div>
  );
}

/**
 * The first tab stop on every route (WCAG 2.4.1). Hidden until it takes
 * keyboard focus. The label lives in the copy as common.nav.skip.
 */
function SkipLink() {
  return (
    <a
      href="#main"
      // The padding sits on the focus variants because `not-sr-only` resets
      // it: a plain px-4 left a 145x17 px target (IMPROVE F3).
      className="sr-only z-50 bg-[color:var(--ground)] font-mono text-[12px] text-[color:var(--fg)] focus-visible:not-sr-only focus-visible:fixed focus-visible:top-2 focus-visible:left-2 focus-visible:inline-flex focus-visible:min-h-11 focus-visible:items-center focus-visible:border focus-visible:border-[color:var(--fg)] focus-visible:px-4 focus-visible:py-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-[color:var(--accent)]"
    >
      {common.nav.skip}
    </a>
  );
}

/**
 * The head for a URL. React Router also matches "/agents/", and a static host
 * serves the built dist/agents/index.html there, so the trailing slash is
 * dropped once here and every lookup below (title, description, the
 * header) sees the canonical path. The registry is the only place a title
 * is written. The landing has its own description here; a lazy page with
 * one gets it from its route handle (useHandleDescription) and every other
 * route the brand line. A path the registry does not know is the not-found
 * page, which a static host answers with 200, so it carries noindex.
 */
export function headFor(raw: string): {
  path: string;
  title: string;
  description: string;
  noindex: boolean;
} {
  const path = raw.length > 1 ? raw.replace(/\/+$/, "") || "/" : raw;
  const match = Object.values(routes).find((route) => route.path === path);
  return {
    path,
    title: match?.title ?? routes.notFound.title,
    description: path === routes.home.path ? home.meta.description : common.brand.description,
    // Utility routes (the dashboard, approvals, not found) stay out of search too.
    noindex: !match || match.group === "utility",
  };
}

/**
 * A lazy chunk that no longer exists (a tab left open across a deploy)
 * fails its import. One automatic reload fetches the new build; a second
 * failure within a minute shows the error page instead of looping.
 */
const RELOAD_FLAG = "baret-chunk-reload";
const CHUNK_ERROR =
  /dynamically imported module|Importing a module script failed|error loading dynamically imported module/i;

function useChunkReload(error: unknown): boolean {
  const chunk = error instanceof Error && CHUNK_ERROR.test(error.message);
  const [reloading, setReloading] = useState(chunk);
  useEffect(() => {
    if (!chunk) return;
    try {
      const last = Number(sessionStorage.getItem(RELOAD_FLAG) ?? 0);
      if (Date.now() - last > 60_000) {
        sessionStorage.setItem(RELOAD_FLAG, String(Date.now()));
        window.location.reload();
        return;
      }
    } catch {
      // Storage blocked: never reload blind, show the page.
    }
    setReloading(false);
  }, [chunk]);
  return reloading;
}

/**
 * The route error page, inside the site chrome. It never prints the raw
 * error to readers (that goes to the console); it offers a reload and the
 * way back to the start.
 */
export function ErrorBoundary() {
  const error = useRouteError();
  const { pathname } = useLocation();
  const reloading = useChunkReload(error);
  const copy = common.errors.unknown;

  useEffect(() => {
    console.error(error);
  }, [error]);

  const action =
    "inline-flex min-h-11 w-max items-center border border-[color:var(--fg)] px-4 text-sm font-semibold";

  return (
    <div className="flex min-h-dvh flex-col">
      <title>{copy.title}</title>
      <meta name="robots" content="noindex" />
      <SkipLink />
      <SiteHeader pathname={headFor(pathname).path} />
      <main id="main" tabIndex={-1} className="flex-1 focus:outline-none">
        {/* Blank for the moment a chunk failure reloads the page. */}
        {reloading ? null : (
          <div className={`mx-auto grid w-full gap-4 py-24 ${ROW}`}>
            <Tag tone="blocked">{copy.tag}</Tag>
            <h1 className="font-display text-display-l">{copy.heading}</h1>
            <p className="max-w-[60ch] text-[color:var(--fg-muted)]">{copy.pageBody}</p>
            <div className="flex flex-wrap gap-3">
              <button type="button" onClick={() => window.location.reload()} className={action}>
                {copy.reload}
              </button>
              <Link to={routes.home.path} className={action}>
                {copy.back}
              </Link>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
