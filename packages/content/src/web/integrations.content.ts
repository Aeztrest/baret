/**
 * /integrations: how to put Baret in front of a signature, and every chain it reads (TASKS.md
 * TF.20, ADR-0031). One page for all chains; no chain leads (ADR-0020).
 *
 * Rules this page keeps:
 *  - The chains, their ids and what each can do come from the registry (apps/web/src/site/chains.ts),
 *    never from this file. A chain the API does not serve yet is listed apart.
 *  - The request kinds are the ones the family adapters accept (packages/chain-<family>/src/engine/request.ts).
 *  - The samples are code, not copy: apps/web/src/docs/samples.ts.
 */
export const integrations = {
  meta: {
    // The page title is a literal in apps/web/src/routes.ts (scripts/route-heads.mjs reads it).
    description:
      "Add a transaction check to your wallet, dApp or AI agent. Every supported chain, from Ethereum and Base to Stellar and NEAR, behind one API call.",
  },
  /** ISO dates, for the page's structured data and the sitemap. Change `updated` with the text. */
  published: "2026-12-29",
  updated: "2026-12-29",

  title: "One integration for every chain",
  body: "The same call, the same answer and the same finding codes on every chain. Adding a chain changes one field and the shape of what you send.",
  actions: {
    primary: { label: "Get an API key", href: "/account" },
    secondary: { label: "Read the docs", href: "/docs" },
  },

  steps: {
    title: "Four steps to integrate",
    items: [
      {
        name: "Take a key",
        body: "Sign in and create one on your dashboard. 10,000 checks a month are free.",
      },
      {
        name: "Find the place",
        body: "The check goes after the transaction is built and before your wallet, custodian or agent signs it.",
      },
      {
        name: "Send what will be signed",
        body: "POST it to /v1/analyze with the chain's id. For an x402 payment, add the terms the site asked for.",
      },
      {
        name: "Act on one word",
        body: "Sign when the answer is Safe. Ask a person on Caution. Stop on Blocked, and on any error or timeout.",
      },
    ],
  },

  chains: {
    title: "Supported chains",
    body: "Put the id in the chain field. The API is on staging and has not had an outside audit.",
    columns: { name: "Chain", id: "Id", check: "How it is checked", limit: "Limit on chain" },
    groups: { mainnet: "Mainnets", testnet: "Testnets" },
    simulation: { trace: "Full simulation", preflight: "Preflight" },
    limit: {
      vault: "Vault",
      "policy-signer": "Smart wallet policy",
      none: "No on-chain limit yet",
    },
    notes: [
      {
        name: "Full simulation",
        body: "Baret runs the transaction without sending it and reads every call inside it.",
      },
      {
        name: "Preflight",
        body: "Baret decodes the transaction, reads the accounts and contracts it touches and works out what it would do.",
      },
      {
        name: "Limit on chain",
        body: "A spending limit the agent cannot skip, enforced by a contract. These contracts are not audited.",
      },
    ],
    next: "Next: {chains}. The API does not answer for it yet.",
  },

  families: {
    title: "What to send",
    body: "Each request below runs as it is once your key is in BARET_API_KEY.",
    tabs: { label: "Chain family", evm: "EVM", stellar: "Stellar", near: "NEAR" },
    copy: { label: "Copy", done: "Copied" },
    kinds: [
      {
        name: "EVM chains",
        body: "A call, a raw transaction, typed data such as a permit or an x402 payment, a sign-in message or an EIP-7702 authorization.",
      },
      {
        name: "Stellar",
        body: "The transaction envelope as XDR in base64, the form every Stellar SDK gives you before signing.",
      },
      {
        name: "NEAR",
        body: "A transaction with its actions as JSON or borsh, or a message to sign.",
      },
    ],
    more: { label: "Read an answer field by field", href: "/docs#answer" },
  },

  uses: {
    title: "Where the check goes",
    items: [
      {
        name: "AI agents",
        body: "Between the tool that builds a payment and the key that signs it. Bind caps and payees to the API key, so a prompt cannot change them.",
        link: { label: "How x402 payments are checked", href: "/x402" },
      },
      {
        name: "Wallets",
        body: "Before the approval screen. Show the verdict and the findings beside the sign button.",
        link: { label: "See every finding code", href: "/docs#codes" },
      },
      {
        name: "Custodians and payment companies",
        body: "In the approval step, in front of whatever signs today. Baret never holds your keys.",
        link: { label: "See the plans", href: "/pricing" },
      },
    ],
  },

  closing: {
    title: "Pick a chain and send your first check.",
    body: "10,000 checks a month are free.",
    actions: {
      primary: { label: "Get an API key", href: "/account" },
      secondary: { label: "See the test results", href: "/benchmark" },
    },
  },
} as const;

export type IntegrationsContent = typeof integrations;
