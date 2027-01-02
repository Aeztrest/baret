/**
 * What is on sale at Paddle (TP.10), per Paddle account: the monthly price of each plan and the
 * client-side token its checkout is opened with. None of it is secret (the token is made to be
 * public). The plans' limits are the rows of `plans`.
 */
export interface PaddleCatalog {
  clientToken: string;
  /** Plan name → price id, smallest plan first. */
  prices: Readonly<Record<string, string>>;
}

export const PADDLE_CATALOG: Readonly<Record<"sandbox" | "live", PaddleCatalog | null>> = {
  sandbox: {
    clientToken: "test_803324b799e5ea6ad99fad11671",
    prices: {
      starter: "pri_01mb30b74eqjfh710bxpdpdx59",
      builder: "pri_01mb30gefkaj9x2rjv2jtfspeh",
      growth: "pri_01mb30gwz27wth43b6pna2ms94",
      scale: "pri_01mb30hbg9t6zbqy06yekjz101",
    },
  },
  // Filled when Paddle has approved the live account; until then a live key stops the start.
  live: null,
};
