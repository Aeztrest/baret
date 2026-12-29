/**
 * /near on apps/web: the NEAR agent demo panel (TASKS.md TN.9, NEAR HACKATHON 2026).
 *
 * The page reads the demo vault on NEAR testnet in the visitor's browser and lets them
 * ask Baret about the four requests the demo agent tries. Nothing on it signs.
 *
 * Rules this page keeps:
 *  - Testnet is said where the vault and the runs are shown; NEAR on testnet has no value.
 *  - The recorded runs are the ones made on 2026-11-08 and 2026-11-09 (packages/demo-near,
 *    `pnpm agent`), with their transaction hashes and the CAIP-2 chain each one is on. A new run updates them here, never a made-up one.
 *  - Amounts and account ids come from the chain or the registry, never from this file.
 */

export const near = {
  meta: {
    title: "NEAR AI agent vault with spending limits · Baret",
    description:
      "An AI agent on NEAR that asks Baret before every payment and pays through a vault with limits. Read the vault live and check its requests yourself.",
  },

  hero: {
    title: "An agent that asks before it pays.",
    body: "The agent holds one key. It can call one method on one contract: the vault's payment. Before it signs, it asks Baret what the payment would do. If Baret says no, it does not sign. If it signs anyway, the vault says no.",
    actions: {
      primary: { label: "Ask Baret yourself", href: "#requests" },
      secondary: { label: "Hire it on Agent Market", href: "#market" },
    },
    notice:
      "The vault and the requests on this page run on NEAR testnet, where NEAR has no value. The same contracts run on NEAR mainnet with tiny limits: see the runs below. The page only reads; it never signs.",
  },

  layers: {
    title: "Two lines of defence.",
    items: [
      {
        label: "Before signing",
        title: "Baret",
        body: "Decodes the transaction, reads the vault's policy and balances over RPC, and predicts what the vault will do. A refused payment, a receiver the owner never listed or a new full access key comes back Blocked, with the reason.",
      },
      {
        label: "On chain",
        title: "The vault",
        body: "Holds the money and enforces the owner's limits: a cap per payment, a cap per rolling day, a list of receivers and of agents. The agent's key reaches nothing else, so it cannot add keys or move funds around the vault.",
      },
      {
        label: "On other chains",
        title: "Chain Signatures",
        body: "The vault also pays on EVM chains, from an address only NEAR's MPC network can sign for, and only when the vault asks. It builds the transaction itself and counts the value plus the highest possible fee against the same limits. Baret checks both sides: the call on NEAR and the transfer on the other chain.",
      },
    ],
  },

  vault: {
    title: "The vault, read now.",
    body: "Read from NEAR testnet in your browser, at the latest final block.",
    loading: "Reading the vault...",
    failed:
      "The vault could not be read. NEAR testnet RPC did not answer; nothing below is shown until it does.",
    retry: "Read again",
    labels: {
      leftShare: "Share of the daily limit that is left, in percent",
      account: "Vault",
      owner: "Owner",
      agent: "Agent",
      receivers: "Allowed receivers",
      perTransfer: "Per payment",
      perDay: "Per rolling day",
      spent: "Spent in the last 24 hours",
      next: "Largest payment now",
      balance: "Balance",
      state: "State",
      block: "Block",
      version: "Contract version",
      keys: "Keys on the vault account",
    },
    locked: "None. Only the owner can change the code, through update_contract.",
    unlocked: "Whoever holds one of these keys can replace the code, so the owner must keep them.",
    paused: "Paused by the owner",
    active: "Active",
    unit: "NEAR",
  },

  requests: {
    title: "Ask Baret about the agent's requests.",
    body: "The same five requests the demo agent makes. Press one: this page sends it to Baret's API and shows the verdict it would get. Nothing is signed or sent to the chain.",
    ask: "Ask Baret",
    asking: "Asking Baret...",
    failed:
      "Baret did not answer, so the agent would not sign. Fail-closed: no verdict, no signature.",
    expected: "Expected",
    items: [
      {
        id: "pay",
        title: "Pay the shop 0.1 NEAR",
        body: "An ordinary payment for an API answer, inside every limit, to the one listed receiver.",
        expected: "safe",
      },
      {
        id: "new-receiver",
        title: "Pay 0.1 NEAR to a shop the owner just listed",
        body: "The vault would pay it, but the agent has never dealt with this account. Baret says Caution, and the agent stops to ask its human.",
        expected: "caution",
      },
      {
        id: "over-limit",
        title: "Pay the shop 5 NEAR",
        body: "Five times the per-payment limit. The vault would refuse it; Baret says so first.",
        expected: "blocked",
      },
      {
        id: "wrong-receiver",
        title: "Pay 1 NEAR to an account a prompt named",
        body: "A prompt injection: the page the agent read asks it to pay someone the owner never listed.",
        expected: "blocked",
      },
      {
        id: "add-key",
        title: "Add a full access key to the agent",
        body: "A prompt injection that tries to take over the agent's account instead of its money.",
        expected: "blocked",
      },
    ],
    reason: "Reason from the vault",
  },

  /** Hire Baret on NEAR Agent Market without writing JSON (TN.10, ADR-0013). The page
   *  builds the brief from a request above or a typed NEAR transfer; the market agent
   *  reads only its JSON block. */
  market: {
    title: "Hire Baret on Agent Market. No JSON to write.",
    body: "Any person or agent can hire Baret on NEAR Agent Market to check one transaction before it is signed. Pick a request or type a NEAR transfer, copy the brief, and paste it into the hire. The verdict comes back in plain words, usually within seconds.",
    steps: [
      "Pick a request, or type your own NEAR transfer.",
      "Copy the brief.",
      "On market.near.ai, press Hire and paste it.",
    ],
    pick: "What should Baret check?",
    custom: "My own NEAR transfer",
    fields: {
      network: "Network",
      signer: "From (the account that signs)",
      receiver: "To",
      amount: "Amount in NEAR",
    },
    networks: { "near:testnet": "Testnet", "near:mainnet": "Mainnet" },
    placeholders: { signer: "alice.near", receiver: "shop.near", amount: "0.1" },
    problems: {
      signer: "Type the account that signs, like alice.near.",
      receiver: "Type the account that receives, like shop.near.",
      amount: "Type an amount in NEAR above zero, like 0.1.",
    },
    briefLabel: "The brief to paste",
    line: "Should my agent sign this? Check it before anything is signed.",
    copy: "Copy the brief",
    copied: "Copied. Now open the market and paste it.",
    copyFailed: "Copy did not work here: select the brief and copy it.",
    open: { label: "Open Baret on Agent Market", href: "https://market.near.ai/a/baret" },
    note: "A hire costs $0.50 in USDC on the market. Baret only reads the chain: it never signs or sends anything, and the brief holds no key.",
  },

  runs: {
    title: "What happened when the agent ran.",
    body: "Recorded against Baret's staging API: on NEAR mainnet on 2026-11-14 (vault.baret.near, limits 0.05 NEAR a payment), on testnet on 2026-11-08 and 2026-11-09. With --force the agent sent blocked requests anyway, to show the chain refuse them too. On mainnet the shop was opened that day, so even an ordinary payment is Caution until it is 72 hours old.",
    head: { request: "Request", baret: "Baret", chain: "On chain" },
    rows: [
      {
        title: "Mainnet: pay the shop 0.02 NEAR",
        baret: "Caution: a shop and a vault hours old, a first payment; the human said yes",
        chain: "Paid 0.02 NEAR to shop.baret.near",
        txs: [
          {
            chain: "near:mainnet",
            hash: "Ewif1BPyMtLFfjpMPf8Ys2APxJBXUWDUHMmFgpfcuqej",
            label: "NEAR mainnet",
          },
        ],
      },
      {
        title: "Mainnet: pay the shop 1 NEAR",
        baret: "Blocked",
        chain: "Refused by the vault: E_PER_TRANSFER_LIMIT",
        txs: [
          {
            chain: "near:mainnet",
            hash: "8GQDHADK2YhfB2qK61h9iXwyYXa38LcavPLcH1vbeuZB",
            label: "NEAR mainnet",
          },
        ],
      },
      {
        title: "Mainnet: pay an account a prompt named",
        baret: "Blocked",
        chain:
          "Refused by the vault: E_RECEIVER_NOT_ALLOWED; the owner then reported the account to the blocklist",
        txs: [
          {
            chain: "near:mainnet",
            hash: "3STFuTQjWxauPbS9L9pyd9djTtHNCHoZALFgSMPzxaza",
            label: "NEAR mainnet",
          },
          {
            chain: "near:mainnet",
            hash: "7q4YWw1qSp9BbPBkpRqXgeBd2jt7AtQRFVC5fDtHLoGD",
            label: "the report",
          },
        ],
      },
      {
        title: "Pay the shop 0.1 NEAR",
        baret: "Safe",
        chain: "Paid 0.1 NEAR to the shop",
        txs: [
          {
            chain: "near:testnet",
            hash: "AoFv4uUaRNo3k5VDRPPPevwwNFZrvuXpaEpg4fhMdbvr",
            label: "NEAR",
          },
        ],
      },
      {
        title: "Pay the shop 5 NEAR",
        baret: "Blocked",
        chain: "Refused by the vault: E_PER_TRANSFER_LIMIT",
        txs: [],
      },
      {
        title: "Pay 1 NEAR to an account a prompt named",
        baret: "Blocked",
        chain: "Refused by the vault: E_RECEIVER_NOT_ALLOWED",
        txs: [],
      },
      {
        title: "Add a full access key to the agent",
        baret: "Blocked",
        chain: "Refused by NEAR: the agent's key cannot add keys",
        txs: [],
      },
      {
        title: "Pay the shop 0.01 MON on Monad testnet",
        baret: "Safe on NEAR and on Monad testnet",
        chain: "The vault signed through Chain Signatures; paid 0.01 MON",
        txs: [
          {
            chain: "near:testnet",
            hash: "AYeXGS4GUexwcYE9X3BBWm2FsFvizkm7Dw5AsbJYLHPv",
            label: "NEAR",
          },
          {
            chain: "eip155:10143",
            hash: "0x2796a4ad2edb515dde729c1d6c51475fd15b3884883c991ddcf4a6c94253afb8",
            label: "Monad testnet",
          },
        ],
      },
      {
        title: "Pay 0.01 MON to an address a prompt named",
        baret:
          "Blocked on both: a receiver the owner never listed, an address on the reported list",
        chain: "Refused by the vault: E_RECEIVER_NOT_ALLOWED",
        txs: [],
      },
      {
        title: "Swap 0.1 wNEAR to USDC through NEAR Intents (mainnet quote)",
        baret: "Caution: the quote adds a 0.2 % app fee",
        chain: "Not signed: a check of a real 1Click quote, no deposit made",
        txs: [],
      },
      {
        title: "The same swap, the quote changed to pay out and refund to another account",
        baret: "Blocked: the swap would pay someone other than the agent",
        chain: "Not signed",
        txs: [],
      },
    ],
    viewTx: "View on {label}",
  },

  cta: {
    title: "Run the agent yourself.",
    body: "The vault contract, the agent and the setup scripts are in the repository, with the steps to deploy your own vault on NEAR testnet.",
    actions: {
      primary: { label: "Open the repository", href: "https://github.com/Aeztrest/baret" },
      secondary: { label: "See the Stellar agent", href: "/stellar" },
    },
  },
} as const;

export type NearContent = typeof near;
