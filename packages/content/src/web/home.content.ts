/**
 * The landing (TASKS.md TF.2). The API comes first (ADR-0015) and no chain leads (ADR-0020).
 *
 * Rules this page keeps:
 *  - The check on the first screen is real: a recorded answer is labelled as recorded with its
 *    date and block, and a press asks the live API.
 *  - Every attack listed has a finding code the engine emits today.
 *  - Numbers come from the benchmark report or the chain registry, never from this file.
 *  - Contracts that are on testnet or not audited say so.
 */
export const home = {
  meta: {
    // What a searcher types; the question stays the page's own headline.
    title: "Baret · Payment security for AI agents and wallets",
    description:
      "Your AI agent is about to pay. Baret checks who gets the money and how much before it signs, and blocks what breaks your rules. Free to start.",
    /** og:image:alt for the static share card in index.html. */
    imageAlt: "The Baret logo: an orange helmet beside the BARET wordmark on a light grid",
  },

  hero: {
    title: "Can you trust your agent with your money?",
    /** The board: who the agent pays, in three steps. At most nine characters a name. */
    board: {
      said: "Your agent thinks it is paying your shop. The signature really pays a thief. With Baret, the payment is blocked.",
      steps: [
        { label: "Your agent thinks it is paying", name: "YOUR SHOP" },
        { label: "The signature really pays", name: "A THIEF" },
        { label: "With Baret, the payment is", name: "BLOCKED" },
      ],
    },
    body: "One changed address and the money is gone. Nobody can take the payment back. Baret checks it before your agent signs.",
    actions: {
      primary: { label: "Use Baret", href: "/account" },
      secondary: { label: "Watch one get blocked", href: "#check" },
    },
    note: "10,000 checks a month are free. No card.",
    pause: "Pause the animation",
    play: "Play the animation",
  },

  /** The working check under the hero. */
  check: {
    title: "Try to get one past Baret",
    body: "Four x402 payments. Pick one, change the address or the amount, and ask the same API your agent would call.",
    legend: "Pick a payment",
    scenarios: {
      payee: { name: "Swapped payee", body: "The signature pays someone else." },
      amount: { name: "Overcharge", body: "One dollar instead of one cent." },
      fresh: { name: "Unknown seller", body: "An address with no history." },
      match: { name: "Honest payment", body: "Same payee, same price." },
    },
    slip: "x402 payment on {network}",
    columns: { field: "Field", asked: "The site asked", signed: "Your agent signs" },
    rows: { payTo: "Pay to", amount: "Amount" },
    edit: "Edit the address or the amount, then check again.",
    inputs: {
      payTo: "Address your agent would pay",
      amount: "Amount your agent would pay, in USDC",
    },
    invalid: {
      payTo: "Enter a full 0x address, 42 characters.",
      amount: "Enter an amount in USDC with at most 6 decimals.",
    },
    run: "Check it live",
    again: "Check again",
    running: "Checking",
    asking: "Asking the live API.",
    idle: { title: "Not checked", body: "This payment changed since the last answer." },
    recorded: "Recorded on {date} at Base block {block}",
    live: "Live answer in {seconds} s, at Base block {block}",
    liveNoBlock: "Live answer in {seconds} s",
    safe: {
      title: "It matches what was asked",
      body: "Same payee, same amount, same asset, and inside the payment caps. No check found a problem.",
    },
    unreachable: {
      title: "Baret did not answer",
      body: "A check that cannot finish counts as Blocked. Your agent does not sign.",
    },
    more: "and {count} more",
  },

  chains: {
    title: "Mainnets the API checks today",
    note: "The API is on staging and has not had an outside audit.",
    more: { label: "Integrate on any of them", href: "/integrations" },
  },

  integrate: {
    title: "One request, before the signature",
    body: "Send what your agent is about to sign. Act on one word in the answer. Your keys stay where they are: Baret never holds them and never signs.",
    points: [
      {
        title: "Works with any wallet or custodian",
        body: "It is an HTTP call, so it sits in front of whatever signs today.",
      },
      {
        title: "Fails closed",
        body: "A timeout, an error or missing data is never Safe. Treat anything but a clean answer as Blocked.",
      },
      {
        title: "Your rules stay out of the agent's reach",
        body: "Bind caps, payees and prices to an API key. A prompt cannot change them.",
      },
    ],
    tabs: { label: "Language", http: "cURL", ts: "TypeScript", answer: "Answer" },
    copy: { label: "Copy", done: "Copied" },
  },

  attacks: {
    title: "What it stops",
    body: "The request looks normal. The signature does something else. Each case has its own code in the answer, so your agent can say why it refused.",
    looks: "Looks like",
    does: "Does",
    items: [
      {
        name: "Swapped payee",
        looks: "Pays the shop",
        does: "Pays someone else",
        code: "X402_DESTINATION_MISMATCH",
      },
      {
        name: "Overcharge",
        looks: "Costs one cent",
        does: "Allows one dollar",
        code: "X402_AMOUNT_MISMATCH",
      },
      {
        name: "Hacked seller",
        looks: "The shop you know",
        does: "Pays a thief's account",
        code: "X402_PAYEE_NOT_PINNED",
      },
      {
        name: "Wrong network",
        looks: "Test money",
        does: "Spends real money",
        code: "X402_NETWORK_MISMATCH",
      },
      {
        name: "Look-alike address",
        looks: "An address you know",
        does: "Pays its twin",
        code: "LOOKALIKE_ADDRESS",
      },
      {
        name: "Reported address",
        looks: "A new payee",
        does: "Pays a listed scam",
        code: "KNOWN_MALICIOUS_ADDRESS",
      },
      {
        name: "Open allowance",
        looks: "Costs nothing now",
        does: "Can empty the token later",
        code: "APPROVAL_TO_WALLET",
      },
      {
        name: "Borrowed login",
        looks: "A sign-in",
        does: "Signs in to another site",
        code: "SIGN_IN_DOMAIN_MISMATCH",
      },
    ],
    more: { label: "See every code in the docs", href: "/docs#codes" },
    guide: { label: "How agents get tricked, in plain words", href: "/agentic-payment-security" },
  },

  limits: {
    title: "If the agent skips the check, the chain still says no",
    body: "An API can be ignored. A spending limit on chain cannot. You own the wallet or the vault, the agent holds a key that can only pay inside your limits.",
    demo: {
      note: "An example day, with the limits of Baret's demo wallet on Stellar: 0.5 USDC a payment, 2 USDC a day.",
      pay: "Agent pays {amount} USDC",
      again: "Start a new day",
      paid: "Paid",
      refused: "Refused by the contract",
      total: "{spent} of {cap} USDC spent",
    },
    columns: { family: "Chains", how: "Where the limit lives", state: "State" },
    rows: [
      {
        family: "Stellar",
        how: "A policy on your own smart wallet. The money never leaves it.",
        state: "Mainnet demo, not audited",
      },
      {
        family: "NEAR",
        how: "A vault you own, with caps and a list of payees per asset.",
        state: "Testnet",
      },
      {
        family: "EVM",
        how: "A vault you own, with a cap per merchant and a daily cap.",
        state: "Monad testnet",
      },
    ],
  },

  proof: {
    title: "Tested on transactions with known answers",
    body: "Every day the live API judges the same {total} transactions. The cases, the labels and the misses are public.",
    /** Beside the count of harmful transactions that were called Safe. */
    missedOf: "of {count} harmful transactions were called Safe",
    harmful: "{count} harmful",
    benign: "{count} ordinary",
    bars: { safe: "Safe", caution: "Caution", blocked: "Blocked" },
    action: { label: "See every case", href: "/benchmark" },
    date: "Run of {date}",
  },

  pricing: {
    title: "Free until you need more than 10,000 checks a month",
    body: "Paid plans and yearly licences for wallets, exchanges and agent platforms are next.",
    action: { label: "See the plans", href: "/pricing" },
  },

  closing: {
    title: "Put a check in front of every signature.",
    body: "Sign in, take a key, send your first request.",
    actions: {
      primary: { label: "Get an API key", href: "/account" },
      secondary: { label: "Read the docs", href: "/docs" },
    },
  },
} as const;

export type HomeContent = typeof home;
