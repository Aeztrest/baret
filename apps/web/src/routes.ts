import { home } from "@baret/content";
import { defineRoutes } from "@baret/routes";

/**
 * Every path the web app serves, declared once. The router, the header, the footer and the
 * route test all read this. Nothing else in the app writes a path as a literal string.
 *
 * Groups:
 *   marketing  the header nav, in this order
 *   page       in search and the sitemap, linked from the menu and the footer, not the bar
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
    title: "API docs: check a payment before signing · Baret",
    label: "Docs",
    group: "marketing",
    load: () => import("./pages/DocsPage.js"),
  },

  pricing: {
    path: "/pricing",
    title: "Pricing: 10,000 free checks a month · Baret",
    label: "Pricing",
    group: "marketing",
    load: () => import("./pages/PricingPage.js"),
  },

  benchmark: {
    path: "/benchmark",
    title: "Benchmark: does Baret catch bad payments? · Baret",
    label: "Benchmark",
    group: "marketing",
    load: () => import("./pages/BenchmarkPage.js"),
  },

  // Every chain and how to integrate (TF.20, ADR-0031).
  integrations: {
    path: "/integrations",
    title: "Supported chains and integration guide · Baret",
    group: "page",
    load: () => import("./pages/IntegrationsPage.js"),
  },

  // One page a chain (TF.22, ADR-0031); the page finds its chain by its own path.
  ethereum: {
    path: "/chains/ethereum",
    title: "Ethereum transaction security API · Baret",
    group: "page",
    load: () => import("./pages/ChainPage.js"),
  },
  base: {
    path: "/chains/base",
    title: "Base transaction security API · Baret",
    group: "page",
    load: () => import("./pages/ChainPage.js"),
  },
  arbitrum: {
    path: "/chains/arbitrum",
    title: "Arbitrum transaction security API · Baret",
    group: "page",
    load: () => import("./pages/ChainPage.js"),
  },
  optimism: {
    path: "/chains/optimism",
    title: "Optimism transaction security API · Baret",
    group: "page",
    load: () => import("./pages/ChainPage.js"),
  },
  polygon: {
    path: "/chains/polygon",
    title: "Polygon transaction security API · Baret",
    group: "page",
    load: () => import("./pages/ChainPage.js"),
  },
  bnb: {
    path: "/chains/bnb-chain",
    title: "BNB Chain transaction security API · Baret",
    group: "page",
    load: () => import("./pages/ChainPage.js"),
  },
  avalanche: {
    path: "/chains/avalanche",
    title: "Avalanche transaction security API · Baret",
    group: "page",
    load: () => import("./pages/ChainPage.js"),
  },
  hyperevm: {
    path: "/chains/hyperevm",
    title: "HyperEVM transaction security API · Baret",
    group: "page",
    load: () => import("./pages/ChainPage.js"),
  },
  monad: {
    path: "/chains/monad",
    title: "Monad transaction security API · Baret",
    group: "page",
    load: () => import("./pages/ChainPage.js"),
  },

  // The guides (TF.25): one page component, the copy finds itself by the path.
  security: {
    path: "/agentic-payment-security",
    title: "Agentic payment security: a plain guide · Baret",
    group: "page",
    load: () => import("./pages/GuidePage.js"),
  },
  limits: {
    path: "/ai-agent-spending-limits",
    title: "AI agent spending limits: how to set them · Baret",
    group: "page",
    load: () => import("./pages/GuidePage.js"),
  },
  compare: {
    path: "/compare",
    title: "Blockaid, GoPlus, Hypernative alternatives · Baret",
    group: "page",
    load: () => import("./pages/GuidePage.js"),
  },
  about: {
    path: "/about",
    title: "What is Baret? Payment security for AI agents",
    group: "page",
    load: () => import("./pages/GuidePage.js"),
  },

  langchain: {
    path: "/guides/langchain",
    title: "LangChain agent payments, checked before signing · Baret",
    group: "page",
    load: () => import("./pages/GuidePage.js"),
  },

  openaiAgents: {
    path: "/guides/openai-agents",
    title: "OpenAI Agents SDK payments, checked before signing · Baret",
    group: "page",
    load: () => import("./pages/GuidePage.js"),
  },

  claudeAgent: {
    path: "/guides/claude-agent-sdk",
    title: "Claude Agent SDK payments, checked before signing · Baret",
    group: "page",
    load: () => import("./pages/GuidePage.js"),
  },

  agentkit: {
    path: "/guides/agentkit",
    title: "Coinbase AgentKit with a check before signing · Baret",
    group: "page",
    load: () => import("./pages/GuidePage.js"),
  },

  // The guide to checking an x402 payment (TF.21).
  x402: {
    path: "/x402",
    title: "x402 payment security for AI agents · Baret",
    group: "page",
    load: () => import("./pages/X402Page.js"),
  },

  // One chain's agent among peers (ADR-0020): linked from the header's menu and
  // the README's chain list, not from the bar.
  near: {
    path: "/near",
    title: "NEAR AI agent vault with spending limits · Baret",
    label: "NEAR agent",
    group: "page",
    load: () => import("./pages/NearPage.js"),
  },
  stellar: {
    path: "/stellar",
    title: "Stellar AI agent wallet with spending limits · Baret",
    label: "Stellar agent",
    group: "page",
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

  // The logo, colours, type and words for whoever writes about Baret (docs/BRAND.md).
  brand: {
    path: "/brand",
    title: "Brand assets and logo files · Baret",
    group: "page",
    load: () => import("./pages/BrandPage.js"),
  },

  // Linked from the footer and from Google's OAuth consent screen (ADR-0019).
  privacy: {
    path: "/privacy",
    title: "Privacy policy · Baret",
    group: "page",
    load: () => import("./pages/PrivacyPage.js"),
  },

  kvkk: {
    path: "/kvkk",
    title: "KVKK Aydınlatma Metni · Baret",
    group: "page",
    load: () => import("./pages/KvkkPage.js"),
  },

  terms: {
    path: "/terms",
    title: "Terms of service · Baret",
    group: "page",
    load: () => import("./pages/TermsPage.js"),
  },

  refunds: {
    path: "/refunds",
    title: "Refund policy · Baret",
    group: "page",
    load: () => import("./pages/RefundsPage.js"),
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
