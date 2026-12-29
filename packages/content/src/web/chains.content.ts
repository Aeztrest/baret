/**
 * /chains/<name>: one page a chain (TASKS.md TF.22, ADR-0031). NEAR and Stellar have pages of
 * their own (/near, /stellar).
 *
 * Rules these pages keep:
 *  - What is written here is true of that chain only. A sentence that fits every chain belongs on
 *    /integrations: pages that repeat each other are dropped by search engines, and by readers.
 *  - Ids, contracts, tokens and floors come from the registry, results from the benchmark run,
 *    never from this file.
 *  - Limits are said on the page: what is not covered, not audited or only on testnet.
 */
export const chainPages = {
  /** ISO date for the sitemap and structured data. Change it with the text. */
  updated: "2026-12-29",

  shared: {
    title: "Check {chain} transactions before they are signed",
    actions: {
      primary: { label: "Get an API key", href: "/account" },
      secondary: { label: "How to integrate", href: "/integrations" },
    },
    notice: "The API is on staging and has not had an outside audit.",
    notes: "What to know on {chain}",
    results: {
      title: "Tested on {chain}",
      body: "The live API judged {total} {chain} transactions with known answers on {date}. {right} came back right.",
      columns: { case: "Transaction", expected: "Right answer", got: "Baret said" },
      more: { label: "See every chain's results", href: "/benchmark" },
    },
    request: {
      title: "A request on {chain}",
      body: "A real transaction from the test set. It runs as it is once your key is in BARET_API_KEY.",
      tab: "cURL",
      label: "Request",
      copy: { label: "Copy", done: "Copied" },
    },
    facts: {
      title: "{chain} in Baret",
      id: "Chain id",
      native: "Fees are paid in",
      usdc: "USDC",
      noUsdc: "None issued by Circle",
      check: "How it is checked",
      floor: "Kept back for fees",
      floorValue: "{strict} {symbol} under Strict, {balanced} {symbol} under Balanced",
      limit: "Limit on chain",
      testnet: "Testnet",
      contracts: "Contracts Baret knows by address",
    },
    others: "Other chains",
  },

  pages: {
    ethereum: {
      chain: "eip155:1",
      name: "Ethereum",
      meta: {
        description:
          "Check an Ethereum transaction, permit or approval before it is signed. One API call simulates it, applies your rules and says Safe, Caution or Blocked.",
      },
      body: "On Ethereum a signature can cost as much as a transaction. A permit moves nothing when you sign it and can empty a token later. Baret reads both.",
      notes: [
        {
          name: "Permits and approvals",
          body: "EIP-2612 permits, Permit2 and NFT operator approvals are read for who gets the right and how much. An unlimited right for a plain wallet is Blocked.",
        },
        {
          name: "Look-alike addresses",
          body: "Baret compares the payee with the addresses this account paid in the last 24 hours, and catches a copy of one of them.",
        },
      ],
    },
    base: {
      chain: "eip155:8453",
      name: "Base",
      meta: {
        description:
          "Check Base transactions and x402 payments before your agent signs. Baret compares the USDC authorization with what the site asked for, then answers.",
      },
      body: "Base is where Baret's x402 checks are tested the most. The live check on the front page asks about a payment on Base, and so do most of the cases below.",
      notes: [
        {
          name: "x402 on Base",
          body: "Payments signed as a USDC authorization or through Permit2 are compared with the site's 402: the payee, the amount, the asset and the network.",
        },
        {
          name: "The right USDC",
          body: "A token is told by its contract address, not its name. A payment in USDbC does not pass for the USDC a site asked for.",
        },
        {
          name: "Sign-in messages",
          body: "A Sign-In with Ethereum message for another site than the one asking is Blocked.",
        },
      ],
    },
    arbitrum: {
      chain: "eip155:42161",
      name: "Arbitrum One",
      meta: {
        description:
          "Check Arbitrum One transactions before they are signed: transfers, token approvals and typed data, simulated and judged by your rules in one API call.",
      },
      body: "Arbitrum makes several blocks a second, so an answer has to say which state it saw. Every verdict names the block it was read at and the time it expires.",
      notes: [
        {
          name: "One moment in time",
          body: "Balances, allowances and the simulation are all read at the same block, so they never contradict each other.",
        },
        {
          name: "Payment history by time",
          body: "The search for look-alike addresses covers the last 24 hours, however many blocks that is.",
        },
      ],
    },
    optimism: {
      chain: "eip155:10",
      name: "OP Mainnet",
      meta: {
        description:
          "Check OP Mainnet transactions before signing. Baret simulates the call on Optimism, reads every approval and transfer in it and applies your own rules.",
      },
      body: "The same request you send for Ethereum works on OP Mainnet with one field changed. Known contracts are Optimism's own, checked on that chain.",
      notes: [
        {
          name: "Wrapping and swapping",
          body: "A deposit into WETH is not mistaken for a payment to a stranger. The test below holds that answer to Safe.",
        },
        {
          name: "Sanctioned addresses",
          body: "A transfer to an address on the OFAC SDN list is Blocked, on OP Mainnet as on every EVM mainnet.",
        },
      ],
    },
    polygon: {
      chain: "eip155:137",
      name: "Polygon PoS",
      meta: {
        description:
          "Check Polygon PoS transactions before signing: USDC payments, approvals and x402 authorizations, simulated on chain and judged by the rules you set.",
      },
      body: "Fees on Polygon are paid in POL. Baret keeps an eye on that balance too, so a payment in USDC does not leave the account unable to move.",
      notes: [
        {
          name: "Native USDC",
          body: "Payment rules use the USDC that Circle issues on Polygon, by its contract address.",
        },
        {
          name: "Blacklisted accounts",
          body: "Circle can freeze a USDC account. The simulation runs the real contract, so a transfer that would fail for that reason fails in the check.",
        },
      ],
    },
    bnb: {
      chain: "eip155:56",
      name: "BNB Smart Chain",
      meta: {
        description:
          "Check BNB Smart Chain transactions before signing. Baret simulates BEP-20 transfers and approvals, knows Binance-Peg tokens and applies your rules.",
      },
      body: "Circle issues no USDC on BNB Smart Chain. The dollar tokens people use there are Binance-Peg, with 18 decimals instead of 6, and Baret treats them as what they are.",
      notes: [
        {
          name: "Payment rules need an asset",
          body: "With no USDC from Circle there is no default payment asset. Name the token your agent may pay in and its caps in your rules.",
        },
        {
          name: "Eighteen decimals",
          body: "An amount copied from another chain is wrong here by a factor of a trillion. Caps are set for each token in its own units.",
        },
      ],
    },
    avalanche: {
      chain: "eip155:43114",
      name: "Avalanche C-Chain",
      meta: {
        description:
          "Check Avalanche C-Chain transactions before signing. One API call simulates the transfer or approval, checks who gets paid and applies your own rules.",
      },
      body: "Baret reads the C-Chain, where Avalanche's EVM contracts live. Transactions on the P-Chain and the X-Chain are not covered.",
      notes: [
        {
          name: "Fees in AVAX",
          body: "Baret can hold back a minimum of AVAX, so an agent does not spend what it needs for fees.",
        },
        {
          name: "USDC on Avalanche",
          body: "Payment rules use the USDC that Circle issues on the C-Chain, by its contract address.",
        },
      ],
    },
    hyperevm: {
      chain: "eip155:999",
      name: "HyperEVM",
      meta: {
        description:
          "Check HyperEVM transactions before signing. Baret simulates the call with every inner step, reads approvals and transfers and applies your own rules.",
      },
      body: "HyperEVM is the EVM side of Hyperliquid. Baret reads its contracts, tokens and approvals. Orders on Hyperliquid's own exchange are not covered.",
      notes: [
        {
          name: "Fees in HYPE",
          body: "Baret can hold back a minimum of HYPE, so an agent does not spend what it needs for fees.",
        },
        {
          name: "New addresses",
          body: "A payment to an address that never sent or held anything comes back as Caution, not as Safe.",
        },
      ],
    },
    monad: {
      chain: "eip155:143",
      name: "Monad",
      meta: {
        description:
          "Check Monad transactions before signing, on mainnet and testnet: transfers, permits and approvals simulated and judged by your rules in one API call.",
      },
      body: "Baret serves Monad mainnet and Monad testnet. The testnet also has the vault, a contract that holds an agent to a spending limit even when it skips the check.",
      notes: [
        {
          name: "The vault on testnet",
          body: "The owner sets a cap for each merchant and a daily cap. The agent's key can only pay inside them. The contract is not audited.",
        },
        {
          name: "Poisoned history",
          body: "An address made to look like one this account pays often is Blocked before the money goes to the copy.",
        },
      ],
    },
  },
} as const;

export type ChainPagesContent = typeof chainPages;
export type ChainPageKey = keyof typeof chainPages.pages;
