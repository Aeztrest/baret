/**
 * /benchmark (TASKS.md TB.15b, TF.7). Every number comes from the report of the daily run
 * (apps/web/src/benchmark), never from this file. The misses are shown with the hits.
 */
export const benchmark = {
  meta: {
    description:
      "Does Baret catch bad payments? Read every test transaction, the right answer and what the live API said. The wrong answers are listed too.",
  },
  title: "What Baret gets right, and what it gets wrong.",
  body: "The live API judges {total} transactions with known answers. Below is the full run of {date}, including the cases it got wrong.",
  stats: {
    caught: { value: "{k} of {n}", label: "Harmful transactions stopped or flagged" },
    blocked: { value: "{k} of {n}", label: "Harmful transactions blocked outright" },
    falseBlocks: { value: "{k} of {n}", label: "Ordinary transactions blocked by mistake" },
    interval: "95% interval: {low}% to {high}%",
  },
  matrixTitle: "Answers by kind of transaction",
  how: {
    title: "How to read it",
    items: [
      {
        name: "Harmful",
        body: "A signature that would lose money or control. Blocked and Caution both count as noticed. Safe is a miss.",
      },
      {
        name: "Ordinary",
        body: "A normal transfer, swap or payment. Blocked is a mistake. Caution can be right, for example with a new address.",
      },
      {
        name: "The limits of this test",
        body: "Baret wrote the cases, and the set is small. It shows what the engine does on known shapes, not how it does on every attack.",
      },
      {
        name: "Run it yourself",
        body: "The cases and the runner are in the repository. The fingerprint names this exact set.",
      },
    ],
    source: {
      label: "Open the cases on GitHub",
      href: "https://github.com/Aeztrest/baret/tree/main/apps/api/benchmark",
    },
    fingerprint: "Fingerprint",
  },
  cases: {
    title: "Every case",
    show: "Show",
    chain: "Chain",
    allChains: "All chains",
    filters: {
      all: "All cases",
      wrong: "Wrong answers",
      harmful: "Harmful",
      benign: "Ordinary",
    },
    count: "{shown} of {total} cases",
    columns: { case: "Transaction", chain: "Chain", expected: "Right answer", got: "Baret said" },
    or: " or ",
    wrong: "Wrong",
    none: "No answer",
    empty: "No case matches.",
  },
  cta: {
    title: "Try it on your own transactions.",
    body: "10,000 checks a month are free.",
    actions: {
      primary: { label: "Get an API key", href: "/account" },
      secondary: { label: "Read the docs", href: "/docs" },
    },
  },
} as const;
export type BenchmarkContent = typeof benchmark;
