/**
 * /account on apps/web, the dashboard (TASKS.md TF.25): an owner signs in with GitHub or
 * Google (ADR-0018, ADR-0019), connects agents, watches what they spend, sets their limits
 * and answers the payments that wait. An agent is one API key. The API routes are
 * /v1/auth/* and /v1/account*.
 *
 * Rules this page keeps:
 *  - A new key is shown once, with a plain warning that it will not be shown again.
 *  - Only what the API returns is shown; no usage is invented.
 *  - Spending is what Baret allowed, never called settled or paid on chain.
 *  - Testnets are said plainly.
 */
export const account = {
  meta: {
    // The page title is a literal in apps/web/src/routes.ts (scripts/route-heads.mjs reads it).
    description:
      "See your AI agents, what they spend and what waits for your approval, and set limits they cannot change.",
  },

  title: "Dashboard",
  loading: "Checking your session",

  signedOut: {
    body: "Sign in to connect your agents, follow what they spend and approve what they ask for. Baret reads your GitHub name and verified e-mail, or your Google e-mail, nothing else.",
    actions: { github: "Sign in with GitHub", google: "Sign in with Google" },
    /** Beside the provider this browser last signed in with. */
    lastUsed: "Last used",
    /** While the browser goes to the provider. */
    opening: { github: "Opening GitHub", google: "Opening Google" },
  },

  /** On the sign-in screen: Turkish law asks for the notice when the data is taken. */
  notices: {
    before: "What Baret keeps when you sign in:",
    privacy: { label: "Privacy policy", href: "/privacy" },
    kvkk: { label: "KVKK notice (Turkish)", href: "/kvkk" },
  },

  /**
   * Before the first key, and again when the texts change. Two statements, because they are two
   * things: the notice informs and asks for no consent; the terms are accepted.
   */
  accept: {
    title: "Before you connect an agent",
    changed: "The terms or the notice changed. Read them again; your keys keep working.",
    notice: { before: "I have read the", label: "KVKK notice", href: "/kvkk" },
    terms: { before: "I accept the", label: "terms of service", href: "/terms" },
    action: "Continue",
    failed: "Your answer was not saved. Try again.",
  },

  unavailable: {
    body: "Sign-in is not open yet. Ask for a key on GitHub meanwhile.",
    action: {
      label: "Ask for a key on GitHub",
      href: "https://github.com/Aeztrest/baret/issues/new?title=API%20key%20request",
    },
  },

  /** By the `signin` query the API's callback adds after a failed sign-in. */
  signinFailed: {
    state: "The sign-in took too long or was started twice. Try again.",
    provider: "GitHub or Google did not confirm the sign-in. Try again.",
    store: "Baret could not open your session. Try again in a minute.",
  },

  signOut: "Sign out",

  /** The page titles, and the names in the side menu. */
  views: {
    overview: "Overview",
    agents: "Agents",
    approvals: "Approvals",
    payments: "Payments",
    checks: "Checks",
    settings: "Settings",
    connect: "Connect an agent",
  },
  nav: {
    control: "Control",
    activity: "Activity",
    settings: "Settings",
    profile: "Your account:",
    early: "Early access",
    waiting: "waiting",
    plan: "{plan} plan",
    month: "{count} checks this month",
  },

  tiles: {
    spent: "Allowed, 24 hours",
    spentNote: "Payments your agents could sign",
    also: "And {rest}",
    checks: "Checks today",
    checksNote: "{count} this month",
    blocked: "Blocked, 30 days",
    blockedNote: "Of {count} checks",
    agents: "Agents",
    agentsNote: "Up to {max} on your plan",
  },

  chart: { table: "Show as a table", chart: "Show as a chart", day: "Day, UTC" },

  settings: {
    profile: "Profile",
    name: "Signed in as",
    since: "Member since",
  },

  /** The plan and paying for it (TP.10). The plans' names, limits and prices are pricing's. */
  billing: {
    title: "Plan",
    sandbox: "Test mode. No real card is charged.",
    current: "You are on {plan}: {count} checks a month for all your agents together.",
    unlimited: "You are on {plan}: no monthly limit.",
    renews: "It renews on {date}.",
    pastDue:
      "The last renewal was not paid. Your plan still works while the card is tried again. Update the card under Payment and invoices.",
    ends: "You cancelled. Your plan works until {date}, then the account goes back to Free.",
    keep: "Keep my plan",
    terms: "Accept the terms on the Connect agent page first. Then you can buy a plan here.",
    columns: { plan: "Plan", limits: "Limits", price: "Price before tax", action: "Choose" },
    yours: "Your plan",
    buy: "Get {plan}",
    change: "Change to {plan}",
    portal: "Payment and invoices",
    confirmTitle: "Confirm the change",
    charge: "You pay {amount} now, tax included, for the rest of this month.",
    credit: "You get {amount} as credit for your next payments.",
    nothing: "You pay nothing now.",
    later: "After that, {plan} is {price} a month, plus tax where it applies.",
    confirm: "Change my plan",
    cancel: "Go back",
    waiting: "Done. Your new plan shows here in a moment.",
    slow: "The payment provider has not confirmed yet. Your plan changes when it does. You do not have to pay again.",
    failures: {
      declined: "The card was declined. Your plan did not change.",
      changed: "Your plan changed since this page was opened. Reload the page.",
      blocked:
        "The payment window did not open. Turn off your ad blocker for this page and try again.",
      failed: "That did not work. Try again in a minute.",
    },
    seller:
      "Paddle sells the plan and takes the payment. Baret never sees your card. You can cancel at any time.",
  },

  create: {
    title: "Connect agent",
    form: "Name your agent",
    body: "Each agent gets its own API key, so its spending and its limits stay its own.",
    label: "Name of the agent",
    placeholder: "Research agent",
    action: "Create its key",
    limit: "You have {max} live agents, the most an account can. Revoke one to connect another.",
    failed: "The key was not created. Try again.",
  },

  created: {
    title: "The key of {agent}",
    body: "Copy it now. It is shown once and Baret keeps only its fingerprint.",
    copy: { label: "Copy the key", done: "Copied" },
    next: "Give the key to your agent and have it ask Baret before it signs. This request shows whether the key works:",
    sample: { label: "Copy the request", done: "Copied" },
    waiting: "Waiting for its first check.",
    waitingPaused: "Live updates are paused, so the first check will not show here.",
    connected: "Connected. Baret answered its first check.",
    rules: "Set its limits",
    dismiss: "Close, I copied the key",
  },

  top: {
    unread: "Spending could not be read",
    onTestnets: "{symbol} on testnets",
    other: "Payments in assets Baret has no decimals for are listed under Payments.",
    note: "These are payments Baret allowed. Baret does not see here whether each one settled.",
  },

  live: {
    first: "Reading",
    updated: "Live, {time}",
    failed: "Not updated since {time}. Baret could not be reached, and tries again.",
    never: "Baret could not read your agents. It tries again every 10 seconds.",
    paused: "Paused at {time}",
    pause: "Pause live updates",
    resume: "Resume live updates",
  },

  /** How long ago, for a check less than a minute old. */
  now: "just now",

  attention: {
    title: "Needs you",
    approval: "{agent} asks to pay {amount} {asset} to {site}.",
    approvalAction: "Decide",
    near: {
      hour: "{agent} has used {percent}% of its hourly limit on {chain}.",
      day: "{agent} has used {percent}% of its daily limit on {chain}.",
    },
    noLimits: "{agent} spends on {chain} with no limit set by you.",
    unreadable:
      "The rules of {agent} on {chain} cannot be read, so its checks there get no answer.",
    noEmail:
      "You set an amount to approve yourself, but no e-mail address. Your agents cannot ask you.",
    rulesAction: "Open its rules",
    emailAction: "Set an address",
  },

  agents: {
    title: "Agents",
    all: "All agents",
    live: "Connected agents, {count} of {max}",
    empty: "No agents yet.",
    seen: "Last check {when}",
    never: "No checks yet",
    noLimits: "No limits set by you",
    noSpending: "Nothing spent yet",
    more: " and {count} more",
    limits: "Spending and limits",
    columns: {
      agent: "Agent",
      day: "Last 24 hours",
      checks: "Checks, 30 days",
      blocked: "Blocked, 30 days",
      seen: "Last check",
    },
    tabs: {
      spending: "Spending",
      rules: "Rules",
      payments: "Payments",
      checks: "Checks",
      settings: "Settings",
    },
    revoked: "Revoked agents",
    unread: "What this agent did could not be read. Its rules are under Rules.",
    revokeTitle: "Stop this agent",
    revokeBody:
      "Revoking its key stops Baret from answering it, for good. Its payments stay listed here.",
    revokeWarning: "This does not take back money or keys the agent already holds.",
  },

  /** An agent's spending in one asset beside its limits. */
  budget: {
    hour: "Last hour",
    day: "Last 24 hours",
    days30: "Last 30 days",
    of: "{spent} of {limit} {asset}",
    noLimit: "{spent} {asset}, no limit",
    unset: "Not set",
    nearest: "Limits in use",
    none: "No limits yet. Open an agent and set them under Rules.",
    columns: { network: "Network", perTx: "One payment", approveAbove: "Asks you above" },
  },

  spending: {
    title: "Spending by day",
    asset: "Asset",
    range: "Days shown",
    days: "{days} days",
    total: "{amount} {asset} in all",
    none: "No payments in these days.",
    failed: "Spending by day could not be read. Try again in a minute.",
  },

  payments: {
    title: "Payments",
    list: "Allowed payments",
    latest: "Latest payments",
    all: "All payments",
    body: "Every x402 payment Baret allowed your agents to sign. A blocked payment is not in this list.",
    none: "No payments yet.",
    failed: "Payments could not be read. Try again in a minute.",
    stale: "The newest payments could not be read. This list may be behind.",
    older: "Show older payments",
    loading: "Loading",
    agent: "Agent",
    everyAgent: "Every agent",
    columns: {
      when: "When",
      agent: "Agent",
      site: "Site",
      amount: "Amount",
      network: "Network",
      payTo: "Paid to",
      verdict: "Verdict",
    },
    verdict: { safe: "Safe", caution: "Caution" },
  },

  approvals: {
    waiting: "Waiting for you",
    none: "No payment waits for you.",
    from: "{agent} asks",
    history: "Earlier requests",
    noHistory: "No earlier requests.",
    failed: "The decision was not saved. Try again.",
    closed: "This request was already decided or has expired.",
    unread: "Approval requests could not be read.",
    status: {
      pending: "Waiting",
      approved: "Approved",
      rejected: "Rejected",
      expired: "Expired",
      used: "Approved and used",
    },
    columns: { when: "Asked", agent: "Agent", site: "Site", amount: "Amount", status: "Answer" },
  },

  start: {
    steps: [
      { title: "Create its key", body: "One key for each agent." },
      { title: "Set its limits", body: "By payment, hour and day. The agent cannot change them." },
      { title: "Watch it work", body: "Its checks and payments show up here within seconds." },
    ],
  },

  keys: {
    created: "Created {date}",
    revoked: "Revoked {date}",
    revoke: "Hold to revoke",
    revoking: "Revoking",
    confirm: "Revoke for good",
    cancel: "Keep it",
  },

  /** Where approval requests for the agents' payments go (TB.24g-2). */
  approvalEmail: {
    title: "Approval e-mail",
    body: "When an agent asks to pay more than the amount you approve yourself, Baret e-mails you here and holds the payment until you decide.",
    current: "Approval requests go to {email}.",
    none: "No address yet. Payments above your approval amount stay blocked until you set one.",
    label: "E-mail address",
    placeholder: "you@example.com",
    action: "Send confirmation link",
    change: "Use another address",
    remove: "Remove",
    sent: "Baret sent a link to {email}. Open it within 24 hours to confirm the address.",
    invalid: "That is not an e-mail address.",
    tooMany: "Five links were sent in the last hour. Try again later.",
    unavailable: "E-mail is not set up on this deployment yet.",
    failed: "The link was not sent. Try again.",
  },

  /** /account/confirm-email, opened from the confirmation e-mail. */
  confirmEmail: {
    title: "Confirm your approval e-mail",
    working: "Confirming",
    done: "{email} now gets your approval requests.",
    invalid: "This link is used, expired or not valid. Ask for a new one on your account page.",
    error: "Something went wrong. Reload the page.",
    action: { label: "Go to your account page", href: "/account" },
  },

  usage: {
    title: "Checks by day",
    total: "{count} checks in 30 days",
    month: "This month, by agent",
    plan: "Your plan this month",
    shared: "All your agents share this limit. Checks of revoked keys count too.",
    of: "{used} of {limit} checks",
    resets: "Starts again on {date}, UTC. Outcomes cover 30 days.",
    unit: "checks",
    uncounted: "Not counted yet",
    byChain: "By network, 30 days",
    columns: {
      agent: "Agent",
      used: "Checks",
      cautions: "Caution",
      blocked: "Blocked",
      chain: "Network",
      checks: "Checks",
    },
    none: "No checks yet.",
    failed: "Checks could not be read. Try again in a minute.",
  },

  rules: {
    title: "Rules",
    body: "These rules belong to the key. Baret applies them to every check the key makes on this chain, and the agent that holds the key cannot change them.",
    chain: "Chain",
    none: "No rules on this chain yet. The agent chooses its own policy in each request.",
    set: "Rules saved on {date}.",
    start: "Start from",
    templates: {
      strict: { name: "Strict", body: "Blocks every warning and unknown contract." },
      balanced: { name: "Balanced", body: "Blocks known attacks and mismatched payments." },
      permissive: { name: "Permissive", body: "Blocks little. For testing only." },
    },
    replaces: "Picking a set replaces every value below.",
    caps: {
      title: "Payment limits, in {asset}",
      perTx: "One payment",
      perHour: "One hour",
      perDay: "One day",
      approveAbove: "Ask me above",
      alertAtPercent: "E-mail me at, in percent of one day",
      hint: "Empty means no limit.",
      approveHint: "Empty means never ask.",
      alertHint: "Goes to your approval address. Empty means no e-mail.",
      noAsset: "Baret has no dollar asset on this chain, so there are no payment limits to set.",
    },
    merchants: {
      title: "Allowed sites",
      body: "With no site here, the agent may pay any site inside the limits. Once you add one, it may pay only the sites listed, at the pinned account and price.",
      origin: "Site",
      originHint: "https://api.example.com",
      payTo: "Account it must pay",
      maxPrice: "Highest price, in {asset}",
      priceHint: "Empty means no price pin.",
      add: "Add a site",
      remove: "Remove {site}",
      removeBlank: "Remove this site",
    },
    save: "Save rules",
    saving: "Saving",
    saved: "Saved. The next check with this key uses these rules.",
    clear: "Remove the rules on this chain",
    clearConfirm: "Remove them",
    clearCancel: "Keep them",
    cleared: "Removed. The agent chooses its own policy on this chain again.",
    failed: "The rules were not saved. Nothing changed.",
    unread: "The rules could not be read, so they cannot be edited now. Reload the page.",
    unsaved: "Not saved yet.",
    invalid: {
      amount: "Enter amounts as numbers with at most {decimals} decimals.",
      percent: "Enter a whole number from 1 to 100, and set a limit for one day.",
      origin: "Enter each site as https:// and its name, with nothing after it.",
      twice: "Each site can be listed once.",
      payTo: "Enter the account each site must pay.",
    },
  },

  howTo: {
    body: "Send the key in the x-api-key header. The API docs show a first request.",
    action: { label: "Read the API docs", href: "/docs" },
  },

  notice: "Keys work at api.usebaret.com.",
  error: "Something went wrong. Reload the page.",
} as const;

export type AccountContent = typeof account;
