/**
 * /pricing (TASKS.md TF.4). Rules this page keeps:
 *  - Only the Free plan can be taken today; its numbers are the API's own limits.
 *  - A planned plan shows its price and says it is not on sale. Its numbers are the rows of the
 *    API's `plans` table (D13); change both together (docs/PRODUCT.md §4).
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
        "10,000 checks a month",
        "60 requests a minute",
        "Up to 5 live keys",
        "Spending rules bound to a key",
      ],
      action: { label: "Get an API key", href: "/account" },
    },
    {
      id: "starter",
      name: "Starter",
      price: "$19",
      open: false,
      body: "For one person with a few working agents.",
      items: ["20,000 checks a month", "60 requests a minute"],
      action: null,
    },
    {
      id: "builder",
      name: "Builder",
      price: "$49",
      open: false,
      body: "For an app or a bot with real users.",
      items: ["60,000 checks a month", "120 requests a minute"],
      action: null,
    },
    {
      id: "growth",
      name: "Growth",
      price: "$199",
      open: false,
      body: "For agent platforms with many payers.",
      items: ["250,000 checks a month", "300 requests a minute"],
      action: null,
    },
    {
      id: "scale",
      name: "Scale",
      price: "$799",
      open: false,
      body: "For wallets and payment companies.",
      items: ["1,000,000 checks a month", "600 requests a minute"],
      action: null,
    },
  ],
  /** Prices are before tax, in Paddle too (owner, 2026-12-30). */
  tax: "Prices are before tax. Sales tax or VAT is added at checkout, where it applies.",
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
        a: "The API reads mainnets today. It has no uptime promise. Test with it first.",
      },
    ],
  },
} as const;
export type PricingContent = typeof pricing;
