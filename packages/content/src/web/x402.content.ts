/**
 * /x402: how to check an x402 payment before an agent signs it (TASKS.md TF.21). The page that
 * answers a search for x402 payment security, so it explains the protocol first.
 *
 * Rules this page keeps:
 *  - Every problem listed has a finding code the engine emits today, and says Blocked or Caution
 *    as the Balanced rules answer it (packages/core/src/findings.ts, policy-templates.ts).
 *  - What the check cannot tell is on the page, not in small print.
 *  - The code sample is code, not copy: apps/web/src/docs/samples.ts.
 */
export const x402 = {
  meta: {
    // The page title is a literal in apps/web/src/routes.ts (scripts/route-heads.mjs reads it).
    description:
      "How x402 payments go wrong when an AI agent signs them, and how one API call compares the 402 request with the signature before any money moves.",
  },
  /** ISO dates, for the page's structured data and the sitemap. Change `updated` with the text. */
  published: "2026-12-29",
  updated: "2026-12-29",

  title: "Check every x402 payment before your agent signs it",
  body: "x402 lets an agent pay a website by signing one message. A signed payment cannot be taken back, so the time to check it is before the signature.",
  actions: {
    primary: { label: "Get an API key", href: "/account" },
    secondary: { label: "Try a live check", href: "/#check" },
  },

  how: {
    title: "How an x402 payment works",
    items: [
      {
        name: "The site asks",
        body: "Your agent requests a page or an API. The site answers with HTTP status 402 and its terms: who to pay, how much, in which asset and on which network.",
      },
      {
        name: "The agent signs",
        body: "Your agent builds a payment from those terms and signs it. On EVM chains this is usually a USDC transfer authorization: a message, not a transaction.",
      },
      {
        name: "The payment settles",
        body: "The agent sends the signature with its next request. The site, or a facilitator it uses, settles it on chain and the agent gets its answer.",
      },
      {
        name: "Where Baret stands",
        body: "Between the first step and the second. It reads the terms and the message about to be signed, and compares them.",
      },
    ],
  },

  problems: {
    title: "What can go wrong, and what Baret answers",
    body: "The answers below are the ones under the Balanced rules. Each comes with a code your agent can act on.",
    items: [
      {
        name: "The payee was swapped",
        body: "The site asked to be paid at one account and the signature pays another.",
        code: "X402_DESTINATION_MISMATCH",
        decision: "blocked",
      },
      {
        name: "The amount grew",
        body: "The signature allows more than the site asked for.",
        code: "X402_AMOUNT_MISMATCH",
        decision: "blocked",
      },
      {
        name: "The asset or the network changed",
        body: "The site asked for one token on one chain, and the signature is for another.",
        code: "X402_NETWORK_MISMATCH",
        decision: "blocked",
      },
      {
        name: "The site itself was hacked",
        body: "The terms and the signature agree, but both name a thief. Pin the site's accounts in your rules and any other account is refused.",
        code: "X402_PAYEE_NOT_PINNED",
        decision: "blocked",
      },
      {
        name: "The agent is stuck in a loop",
        body: "Each payment is small and the total is not. Caps per hour and per day count the payments before this one.",
        code: "X402_DAILY_CAP_EXCEEDED",
        decision: "blocked",
      },
      {
        name: "The site changed where it is paid",
        body: "Your agent paid this site before, at another account. It can be an ordinary move or a break-in, so you decide.",
        code: "X402_PAYEE_CHANGED",
        decision: "caution",
      },
    ],
    more: { label: "See every code in the docs", href: "/docs#codes" },
  },

  call: {
    title: "Put the check in your agent",
    body: "Call the API after the payment is built and before it is signed. Send the site's terms as they came. Sign only when the answer is Safe.",
    tabs: { label: "Language", ts: "TypeScript", answer: "Answer" },
    copy: { label: "Copy", done: "Copied" },
  },

  rules: {
    title: "Rules a prompt cannot change",
    body: "Bind your rules to an API key. The agent can ask, but it cannot raise its own limits.",
    items: [
      {
        name: "Caps",
        body: "The most your agent may pay at once, in an hour and in a day, for each asset. The hour and the day roll with every payment.",
      },
      {
        name: "Allowed sites",
        body: "A list of sites the agent may pay. A 402 from anywhere else is Blocked.",
      },
      {
        name: "Pinned accounts and prices",
        body: "For each site, the accounts it may be paid at and the most it may charge. The site's own terms cannot overrule them.",
      },
      {
        name: "Your approval",
        body: "Above an amount you choose, the payment waits until you approve exactly those terms.",
      },
    ],
  },

  limits: {
    title: "What a check before signing cannot tell you",
    items: [
      {
        name: "Whether the site delivers",
        body: "Baret checks the payment, not what you get for it. A site can take an honest payment and send nothing.",
      },
      {
        name: "What happens after the signature",
        body: "Settlement is between the site, its facilitator and the chain. Baret has given its answer by then.",
      },
      {
        name: "A site that was always dishonest",
        body: "With no pins, no history and no report against it, a new payee looks new, not bad. Caps keep that loss small.",
      },
      {
        name: "Where Baret itself stands",
        body: "The API is on staging and has not had an outside audit. Test with it first.",
      },
    ],
  },

  questions: {
    title: "Questions about x402 security",
    items: [
      {
        q: "Can an x402 payment be reversed?",
        a: "No. Once the signed payment settles on chain, only the receiver can send the money back.",
      },
      {
        q: "Does Baret hold my keys or my money?",
        a: "No. You send what is about to be signed and get an answer. Your wallet or custodian still signs.",
      },
      {
        q: "What if Baret does not answer?",
        a: "Treat it as Blocked. An error, a timeout or missing data never counts as Safe.",
      },
      {
        q: "What does it cost to check x402 payments?",
        a: "The Free plan covers 10,000 checks a month per key. Paid plans are planned and not on sale yet.",
      },
    ],
  },

  closing: {
    title: "Check the next payment before it is signed.",
    body: "10,000 checks a month are free.",
    actions: {
      primary: { label: "Get an API key", href: "/account" },
      secondary: { label: "Read the docs", href: "/docs#agent" },
    },
  },
} as const;

export type X402Content = typeof x402;
