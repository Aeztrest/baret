import { home } from "@baret/content";
import { defineRoutes } from "@baret/routes";

/**
 * Every path the web app serves, declared once. The router, the header, the footer and the
 * route test all read this. Nothing else in the app writes a path as a literal string.
 *
 * Groups:
 *   marketing  the header nav, in this order
 *   demo       the six threat sites, linked from "Live demos"
 *   utility    reachable but not in the header, and out of search
 */
export const routes = defineRoutes({
  home: {
    path: "/",
    title: home.meta.title,
    // Not used by the router: router.tsx imports the landing statically.
    // Kept for the RouteDef contract, `warm` and the route test; a static
    // import here would close a cycle. The build's
    // INEFFECTIVE_DYNAMIC_IMPORT notice for it is filtered in vite.config.ts.
    load: () => import("./pages/HomePage.js"),
  },

  // The API comes first (ADR-0015): its docs lead the header nav.
  docs: {
    path: "/docs",
    title: "API docs · Baret",
    label: "Docs",
    group: "marketing",
    load: () => import("./pages/DocsPage.js"),
  },

  pricing: {
    path: "/pricing",
    title: "Pricing · Baret",
    label: "Pricing",
    group: "marketing",
    load: () => import("./pages/PricingPage.js"),
  },

  benchmark: {
    path: "/benchmark",
    title: "Benchmark · Baret",
    label: "Benchmark",
    group: "marketing",
    load: () => import("./pages/BenchmarkPage.js"),
  },

  showcase: {
    path: "/showcase",
    title: "Live demos · Baret",
    label: "Live demos",
    group: "marketing",
    load: () => import("./pages/DemosPage.js"),
  },

  scrybe: {
    path: "/scrybe",
    title: "Scrybe",
    label: "Scrybe",
    group: "demo",
    load: () => import("./sites/ScrybePage.js"),
  },

  novaswap: {
    path: "/novaswap",
    title: "NovaSwap",
    label: "NovaSwap",
    group: "demo",
    load: () => import("./sites/NovaSwapPage.js"),
  },

  pixeldrop: {
    path: "/pixeldrop",
    title: "PixelDrop",
    label: "PixelDrop",
    group: "demo",
    load: () => import("./sites/PixelDropPage.js"),
  },

  orbityield: {
    path: "/orbityield",
    title: "OrbitYield",
    label: "OrbitYield",
    group: "demo",
    load: () => import("./sites/OrbitYieldPage.js"),
  },

  claimhub: {
    path: "/claimhub",
    title: "ClaimHub",
    label: "ClaimHub",
    group: "demo",
    load: () => import("./sites/ClaimHubPage.js"),
  },

  launchpad: {
    path: "/launchpad",
    title: "LaunchPad",
    label: "LaunchPad",
    group: "demo",
    load: () => import("./sites/LaunchPadPage.js"),
  },

  // One chain's demo among peers (ADR-0020): linked from /showcase and the
  // README's chain list, not from the header nav.
  near: {
    path: "/near",
    title: "NEAR agent vault · Baret",
    label: "NEAR agent",
    group: "utility",
    load: () => import("./pages/NearPage.js"),
  },
  stellar: {
    path: "/stellar",
    title: "Stellar agent wallet · Baret",
    label: "Stellar agent",
    group: "utility",
    load: () => import("./pages/StellarPage.js"),
  },

  // A developer's own keys (TP.9, ADR-0018): linked from /docs, not listed in the nav.
  account: {
    path: "/account",
    title: "Dashboard · Baret",
    group: "utility",
    load: () => import("./pages/AccountPage.js"),
  },

  // Opened from Baret's e-mails (TB.24g-2b); the link's token is in the fragment.
  confirmEmail: {
    path: "/account/confirm-email",
    title: "Confirm your approval e-mail · Baret",
    group: "utility",
    load: () => import("./pages/ConfirmEmailPage.js"),
  },
  approve: {
    path: "/approve",
    title: "Approve a payment · Baret",
    group: "utility",
    load: () => import("./pages/ApprovePage.js"),
  },

  // Linked from the footer and from Google's OAuth consent screen (ADR-0019).
  privacy: {
    path: "/privacy",
    title: "Privacy policy · Baret",
    group: "utility",
    load: () => import("./pages/PrivacyPage.js"),
  },

  terms: {
    path: "/terms",
    title: "Terms of service · Baret",
    group: "utility",
    load: () => import("./pages/TermsPage.js"),
  },

  notFound: {
    path: "/*",
    title: "Not found",
    group: "utility",
    hidden: true,
    load: () => import("./pages/NotFoundPage.js"),
  },
});

export type WebRoute = keyof typeof routes;

/** The six demo paths, so the layout knows when to drop the marketing chrome. */
export const DEMO_PATHS: ReadonlySet<string> = new Set(
  Object.values(routes)
    .filter((route) => route.group === "demo")
    .map((route) => route.path),
);

const warmed = new Set<WebRoute>();

/**
 * Starts loading a route's chunk on intent (pointerenter or focus of a link to
 * it), so the click renders at once (IMPROVE E8). Each route is fetched at
 * most once; a failed fetch is forgotten so the real navigation retries it.
 * Speculation Rules are deliberately not used: Chromium-only and built for
 * multi-page sites.
 */
export function warm(key: WebRoute): void {
  if (warmed.has(key)) return;
  warmed.add(key);
  routes[key].load().catch(() => warmed.delete(key));
}

/** The registry key whose path is `path`, for warming a link by its href. */
export function routeKeyFor(path: string): WebRoute | undefined {
  return (Object.keys(routes) as WebRoute[]).find((key) => routes[key].path === path);
}
