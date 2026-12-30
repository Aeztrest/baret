/**
 * /pricing (TASKS.md TF.4). Rules this page keeps:
 *  - Only the Free plan can be taken today; its numbers are the API's own limits.
 *  - A planned plan shows its price and says it is not on sale. Its quota is not decided, so
 *    none is written here.
 *  - No comparison with another company's prices.
 */
export const pricing = {
  meta: {
    description:
      "Check 10,000 payments a month for free, on every chain Baret reads. No card needed. See what the planned paid plans and yearly licences will cost.",
  },
  title: "Free while you build.",
  body: "The Free plan runs every check on every chain. Paid plans raise the limits. They do not add safety you were missing.",
  month: "a month",
  plans: [
    {
      id: "free",
      name: "Free",
      price: "$0",
      open: true,
      body: "For building, testing and small agents.",
      items: [
        "10,000 checks a month per key",
        "60 requests a minute",
        "Up to 5 live keys",
        "Spending rules bound to a key",
      ],
      action: { label: "Get an API key", href: "/account" },
    },
    {
      id: "builder",
      name: "Builder",
      price: "$99",
      open: false,
      body: "For one agent or app with real users.",
      items: ["A higher monthly limit", "A higher request rate"],
      action: null,
    },
    {
      id: "growth",
      name: "Growth",
      price: "$499",
      open: false,
      body: "For agent platforms with many payers.",
      items: ["Everything in Builder", "Limits for many agents"],
      action: null,
    },
    {
      id: "scale",
      name: "Scale",
      price: "$1,500+",
      open: false,
      body: "For wallets, exchanges and payment companies.",
      items: ["Everything in Growth", "Limits set with you"],
      action: null,
    },
  ],
  soon: "Planned, not on sale yet",
  licence: {
    title: "Yearly licence",
    price: "$25,000 to $150,000 a year",
    body: "For companies that need their own terms, a private deployment or the threat feed. Tell us what you sign and on which chains.",
    action: {
      label: "Ask about a licence",
      href: "https://github.com/Aeztrest/baret/issues/new?title=Licence%20request",
    },
  },
  questions: {
    title: "Before you start",
    items: [
      {
        q: "What counts as a check?",
        a: "One answered call to /v1/analyze. Reading your usage, the chains or the finding codes is free.",
      },
      {
        q: "What happens at the limit?",
        a: "The API answers 429 until the first of the next month, UTC. It never answers Safe because you ran out, so treat it as Blocked.",
      },
      {
        q: "Does Baret take a share of payments?",
        a: "No. Baret never holds your money or your keys, and it does not sit in the payment.",
      },
      {
        q: "Is it ready for production?",
        a: "The API reads mainnets today but runs on staging, without an uptime promise or an outside audit. Test with it first.",
      },
    ],
  },
} as const;
export type PricingContent = typeof pricing;
