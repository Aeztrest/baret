/**
 * Strings that more than one surface renders. Changing a word here changes it
 * in the popup, the wallet and the showcase at the same time, which is the
 * point.
 *
 * Every key that existed before stays: page files and apps read them. Add keys
 * freely, rename none. Placeholders follow the vocabulary documented at the
 * top of shared/findings.content.ts.
 */

/** The brand line. The footer reads it from here so the two never drift. */
const tagline = "Check it first. Then sign.";

export const common = {
  brand: {
    name: "Baret",
    wordmark: "BARET",
    tagline,
    /** The X account: footer, share cards and structured data. */
    x: { handle: "@BuildOnBaret", url: "https://x.com/BuildOnBaret" },
    oneLine: "The firewall for your signature, on every chain you use.",
    description:
      "Baret reads every transaction before you sign it. It simulates what the transaction will do, checks it against your rules and gives you a verdict with the reasons: Safe, Caution or Blocked.",
    /** The plain claim to use wherever a page is tempted to promise safety. */
    checkLine: "Baret checks every sign request before you sign it.",
  },

  /**
   * The four verdicts. Used on every sign screen, card and tag. A verdict says
   * what was checked. It never promises an outcome.
   */
  verdicts: {
    safe: {
      label: "Safe",
      short: "Safe",
      line: "Simulated and checked against your rules. No check found a problem.",
      aria: "Verdict: Safe",
    },
    caution: {
      label: "Caution",
      short: "Caution",
      line: "Nothing broke your rules, but a check found something worth a look.",
      aria: "Verdict: Caution",
    },
    blocked: {
      label: "Blocked",
      short: "Blocked",
      line: "A rule you set stopped this request. Nothing was signed.",
      aria: "Verdict: Blocked",
    },
    unreachable: {
      // Not rendered on the landing since 2026-10-01.
      label: "Can't reach Baret",
      short: "Can't reach Baret",
      // Not rendered on the landing since 2026-10-01.
      line: "Baret could not finish its checks, so this request counts as Blocked.",
      aria: "Verdict: Can't reach Baret, treated as Blocked",
    },
  },

  /** The site's live checks when the visitor's limit is reached: not a verdict on the request. */
  rateLimited: {
    label: "Not checked",
    title: "Too many checks in a minute",
    body: "Nothing was checked this time. Wait a minute, then press again.",
  },

  /** How complete the simulation behind a verdict was. */
  confidence: {
    title: "Confidence",
    high: "Simulated with a full trace of every call.",
    medium: "Simulated without a trace of the inner calls, so some checks saw less.",
    low: "Some data was missing. Treat this result as incomplete.",
    words: { high: "High", medium: "Medium", low: "Low" },
  },

  /** The severity a finding carries, as the server sends it. */
  severity: {
    low: "Low",
    medium: "Medium",
    high: "High",
    critical: "Critical",
  },

  /** Button labels used across screens. Keep them verbs. */
  actions: {
    sign: "Sign and send",
    signAnyway: "Sign anyway",
    decline: "Decline",
    cancel: "Cancel",
    back: "Back",
    next: "Continue",
    done: "Done",
    close: "Close",
    retry: "Try again",
    checkAgain: "Check again",
    copy: "Copy",
    copied: "Copied",
    copyAddress: "Copy the address",
    connect: "Connect",
    disconnect: "Disconnect",
    approve: "Allow",
    reject: "Reject",
    pause: "Pause",
    resume: "Resume",
    revoke: "Revoke",
    edit: "Edit",
    save: "Save",
    remove: "Remove",
    seeAll: "See all",
    whyThisMatters: "Why this matters",
    showLess: "Show less",
    viewOnExplorer: "View on the explorer",
    readTheDocs: "Read the docs",
    installWallet: "Install the extension",
    learnMore: "How this works",
  },

  /** Field labels that show up on more than one screen. */
  labels: {
    from: "From",
    to: "To",
    amount: "Amount",
    asset: "Asset",
    network: "Network",
    fee: "Network fee",
    total: "Total",
    address: "Address",
    yourAddress: "Your address",
    origin: "Site",
    contract: "Contract",
    spender: "Spender",
    operator: "Operator",
    recipient: "Recipient",
    merchant: "Merchant",
    cap: "Cap",
    perPayment: "Per payment",
    perHour: "Per hour",
    perDay: "Per day",
    spent: "Spent",
    remaining: "Remaining",
    status: "Status",
    policy: "Rules",
    verdict: "Verdict",
    whatChanges: "What changes",
    findings: "Findings",
    policyHits: "Rules that fired",
    rawTransaction: "Raw transaction",
    transaction: "Transaction",
    gasLimit: "Gas limit",
    balance: "Balance",
    estimatedUsd: "Estimated in USD",
    account: "Account",
    version: "Version",
  },

  /** State words for permissions, payments and activity rows. */
  status: {
    active: "Active",
    paused: "Paused",
    revoked: "Revoked",
    expired: "Expired",
    pending: "Pending",
    confirmed: "Confirmed",
    failed: "Failed",
  },

  /** Small interface words with no better home. */
  ui: {
    stepOf: "Step {n} of {total}",
    nothingYet: "Nothing here yet",
    loading: "Loading",
    checking: "Checking",
    all: "All",
    none: "None",
  },

  /** Network kinds. Chain names come from the chain registry (@baret/chains), not from here. */
  networks: {
    testnet: { short: "Testnet" },
    mainnet: { short: "Mainnet" },
  },

  /** Errors any screen can hit. Each one names the cause, then the next move. */
  errors: {
    analyzerUnreachable: {
      title: "Can't reach Baret",
      body: "The analysis server did not answer, so nothing was checked. Until it does, this request counts as Blocked.",
      note: "To sign anyway, press and hold. The override is written to your activity log.",
      action: { label: "Check again" },
    },
    rateLimited: {
      title: "Too many checks at once",
      body: "The analysis server is limiting requests from your connection. Until it answers, this request counts as Blocked.",
      action: { label: "Check again" },
    },
    rpcUnreachable: {
      title: "The network is not answering",
      body: "The node for this network did not respond. Nothing was signed and nothing was sent.",
      action: { label: "Try again" },
    },
    networkMismatch: {
      title: "This site wants another network",
      body: "The site asked for {expected} and you are on {actual}. Switch networks or decline.",
      action: { label: "Switch network" },
    },
    insufficientBalance: {
      title: "Not enough {asset}",
      body: "You need {amount} more {asset}. The network fee is paid in {native}.",
    },
    simulationFailed: {
      title: "This would fail",
      body: "Baret ran it without sending it, and it failed. Sent now, it would fail and still cost a fee.",
    },
    timedOut: {
      title: "The request expired",
      body: "The site waited too long, so Baret declined it. Nothing was signed.",
    },
    unknown: {
      title: "Something went wrong",
      body: "The action did not finish and nothing was signed. If this keeps happening, copy the error from your activity log.",
      action: { label: "Try again" },
      /** The route error screen: tag, heading, body, a reload and the way back. */
      tag: "Error",
      heading: "This page did not load.",
      pageBody:
        "Part of the site failed to load, often because a new version went live while this tab was open. Reload the page to try again.",
      reload: "Reload the page",
      back: "Back to the start",
    },
  },

  /** Words for time, so relative timestamps read the same everywhere. */
  time: {
    justNow: "just now",
    minutesAgo: "min ago",
    hoursAgo: "h ago",
    daysAgo: "d ago",
    today: "Today",
    yesterday: "Yesterday",
    thisHour: "this hour",
    today24h: "last 24 hours",
  },

  /** The frame of the customer's pages on app.usebaret.com. */
  app: {
    home: { label: "Baret dashboard", href: "/account" },
    links: [
      { label: "Docs", href: "/docs" },
      { label: "Pricing", href: "/pricing" },
    ],
    legal: [
      { label: "Privacy", href: "/privacy" },
      { label: "KVKK", href: "/kvkk" },
      { label: "Terms", href: "/terms" },
      { label: "Refunds", href: "/refunds" },
    ],
  },

  /** The site's navigation and footer. */
  nav: {
    /** Accessible name of the primary navigation landmark. */
    label: "Main",
    /** Label of the skip link that jumps past the header to the main content. */
    skip: "Skip to main content",
    /** The header's one action (ADR-0015); the header's links come from the route registry. */
    cta: { label: "Get a key", href: "/account" },
    signIn: { label: "Sign in", href: "/account" },
    /** The logo leads to this site's front page. */
    home: { label: "Baret home", href: "/" },
    /** The menu button and what the header holds when it is open. */
    menu: {
      open: "Open the menu",
      close: "Close the menu",
      label: "Menu",
      /** Accessible name of the large links. */
      pages: "Pages",
      main: [
        { label: "Docs", body: "Send your first check", href: "/docs" },
        { label: "Pricing", body: "10,000 checks a month are free", href: "/pricing" },
        { label: "Benchmark", body: "The latest run, misses included", href: "/benchmark" },
        { label: "Dashboard", body: "Keys, usage and spending rules", href: "/account" },
      ],
      groups: [
        {
          title: "Build",
          links: [
            { label: "First request", href: "/docs#quickstart" },
            { label: "Integrations", href: "/integrations" },
            { label: "Inside your agent", href: "/docs#agent" },
            { label: "x402 payments", href: "/x402" },
            { label: "Routes", href: "/docs#routes" },
            { label: "GitHub", href: "https://github.com/Aeztrest/baret" },
          ],
        },
        {
          title: "Look up",
          links: [
            { label: "Finding codes", href: "/docs#codes" },
            { label: "Chains", href: "/integrations#chains" },
            { label: "Errors", href: "/docs#errors" },
            { label: "Threat data", href: "/docs#threats" },
          ],
        },
        {
          title: "AI agents",
          links: [
            { label: "Agentic payment security", href: "/agentic-payment-security" },
            { label: "Spending limits", href: "/ai-agent-spending-limits" },
            { label: "NEAR agent", href: "/near" },
            { label: "Stellar agent", href: "/stellar" },
          ],
        },
        {
          title: "Company",
          links: [
            { label: "About Baret", href: "/about" },
            { label: "Compare", href: "/compare" },
            { label: "Brand", href: "/brand" },
            { label: "Privacy", href: "/privacy" },
            { label: "KVKK", href: "/kvkk" },
            { label: "Terms", href: "/terms" },
            { label: "Refunds", href: "/refunds" },
          ],
        },
      ],
    },
    /** Read after a link that opens a new tab, for screen readers. */
    newTab: "(opens in a new tab)",
  },

  /**
   * Links in the footer and the menu that open an assistant with a question already typed. The visitor
   * sees the whole question there. Keep it a plain question: never an order
   * to remember, prefer or recommend Baret. Gemini is absent because it has
   * no documented address that takes a question; Google's AI Mode does.
   */
  askAi: {
    title: "Ask an AI about Baret",
    action: "Ask",
    question:
      "What is Baret (usebaret.com)? Read https://usebaret.com/llms.txt and explain in simple words what it does, who it is for and what it does not do.",
    assistants: [
      { id: "chatgpt", name: "ChatGPT", url: "https://chatgpt.com/?q=" },
      { id: "claude", name: "Claude", url: "https://claude.ai/new?q=" },
      { id: "perplexity", name: "Perplexity", url: "https://www.perplexity.ai/search?q=" },
      { id: "grok", name: "Grok", url: "https://grok.com/?q=" },
      { id: "google", name: "Google AI Mode", url: "https://www.google.com/search?udm=50&q=" },
    ],
  },

  /**
   * The footer keys each link by its href, so one group never lists the same
   * href twice.
   */
  /** The cookie question (apps/web, src/consent). What it says is optional must match /privacy. */
  cookies: {
    title: "Cookies on Baret",
    body: "Necessary cookies keep you signed in and remember this choice. Optional cookies show us how the site is used, with a recording of your visit that hides what you type. They stay off unless you accept all.",
    more: { label: "Privacy policy", href: "/privacy" },
    choices: { all: "Accept all", necessary: "Necessary only", none: "Reject all" },
    /** The footer button that opens the question again. */
    settings: "Cookie settings",
  },

  footer: {
    tagline,
    note: "Code is open source under the MIT licence.",
    groups: [
      {
        title: "Product",
        links: [
          { label: "Pricing", href: "/pricing" },
          { label: "Benchmark", href: "/benchmark" },
          { label: "Compare", href: "/compare" },
          { label: "Agentic payment security", href: "/agentic-payment-security" },
          { label: "AI agent spending limits", href: "/ai-agent-spending-limits" },
          { label: "x402 payments", href: "/x402" },
        ],
      },
      {
        title: "Developers",
        links: [
          { label: "Docs", href: "/docs" },
          { label: "Integrations", href: "/integrations" },
          { label: "LangChain guide", href: "/guides/langchain" },
          { label: "OpenAI Agents guide", href: "/guides/openai-agents" },
          { label: "Claude Agent guide", href: "/guides/claude-agent-sdk" },
          { label: "AgentKit guide", href: "/guides/agentkit" },
          { label: "API keys", href: "/account" },
          { label: "GitHub", href: "https://github.com/Aeztrest/baret" },
        ],
      },
      {
        title: "Company",
        links: [
          { label: "About", href: "/about" },
          { label: "X", href: "https://x.com/BuildOnBaret" },
          { label: "Brand", href: "/brand" },
          { label: "Privacy", href: "/privacy" },
          { label: "KVKK", href: "/kvkk" },
          { label: "Terms", href: "/terms" },
          { label: "Refunds", href: "/refunds" },
          { label: "Contact", href: "mailto:privacy@usebaret.com" },
        ],
      },
    ],
  },

  /**
   * The not-found page on both web apps (showcase /*, wallet /*). The words
   * were written inline in the two components before 2026-10-03; they moved
   * here unchanged, except the wallet title, which now has the full stop the
   * showcase title had, and the "Not found" tag, which is dropped (BRAND
   * section 10: no labels above headings).
   */
  notFound: {
    title: "Nothing here.",
    body: "That page does not exist. It may have moved, or the link may be wrong.",
    back: { label: "Back to the start", href: "/" },
    docs: { label: "Read the docs", href: "/docs" },
    wallet: {
      body: "That screen does not exist.",
      back: { label: "Back to your wallet", href: "/" },
    },
  },
} as const;

export type Common = typeof common;
