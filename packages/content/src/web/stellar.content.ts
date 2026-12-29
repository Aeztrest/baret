/**
 * /stellar on apps/web: the Stellar agent demo panel (TASKS.md T3.5).
 *
 * The page reads the agent's smart wallet on Stellar mainnet in the visitor's browser and
 * lets them ask Baret about three payments the agent could try. Nothing on it signs.
 *
 * Rules this page keeps:
 *  - Mainnet is said where the wallet is shown, with what is at stake: a few USDC, small
 *    caps, a limit contract that is not audited.
 *  - The recorded runs are the ones on chain (2026-10-07 and 2026-10-11 on mainnet, the
 *    2026-12-15 renewal, the 2026-12-15 rehearsal on testnet), with their hashes and the
 *    CAIP-2 chain each one is on. They were made with the spend-limit tool, which does not
 *    ask Baret: the page says so and never puts a Baret answer on them.
 *  - Amounts, limits and account ids come from the chain or the registry, never from this file.
 */

export const stellar = {
  meta: {
    title: "Stellar AI agent wallet with spending limits · Baret",
    description:
      "An AI agent on Stellar mainnet that pays from a smart wallet with limits. Read the wallet live and ask Baret about the agent's requests yourself.",
  },

  hero: {
    title: "An agent with a spending limit it cannot lift.",
    body: "The agent holds one key on its owner's smart wallet. That key can move one token, and every payment it signs goes past a limit contract first. Before it signs, it asks Baret what the payment would do, and Baret reads the same limits.",
    actions: {
      primary: { label: "Ask Baret yourself", href: "#requests" },
      secondary: { label: "Read the wallet", href: "#wallet" },
    },
    notice:
      "The wallet on this page is on Stellar mainnet and holds a few real USDC. Its limits are small on purpose, and the limit contract is not audited. The page only reads; it never signs.",
  },

  layers: {
    title: "Two lines of defence, and an owner.",
    items: [
      {
        label: "Before signing",
        title: "Baret",
        body: "Decodes the payment, reads the wallet's signers and the limits the owner set, and predicts what the wallet will do. A payment over a limit, to someone the owner never approved, or after the permission ran out comes back Blocked, with the reason.",
      },
      {
        label: "On chain",
        title: "The limit contract",
        body: "The wallet asks it about every payment the agent's key signs: one receiver, a cap per payment, a cap per rolling 24 hours, and a date the permission ends. It refuses everything else, so the key cannot change the wallet or pay anyone new.",
      },
      {
        label: "In control",
        title: "The owner",
        body: "The only admin of the wallet. Grants the permission, pauses it, withdraws it, or renews it before it ends. The agent's key expires with the permission, so a forgotten agent stops on its own.",
      },
    ],
  },

  wallet: {
    title: "The wallet, read now.",
    body: "Read from Stellar mainnet in your browser, at the latest ledger.",
    loading: "Reading the wallet...",
    failed:
      "The wallet could not be read. Stellar RPC did not answer; nothing below is shown until it does.",
    retry: "Read again",
    labels: {
      leftShare: "Share of the daily limit that is left, in percent",
      wallet: "Smart wallet",
      agent: "Agent key",
      merchant: "Allowed receiver",
      policy: "Limit contract",
      perPayment: "Per payment",
      perDay: "Per rolling 24 hours",
      left: "Left for the next 24 hours",
      until: "Permission until",
      state: "State",
      balance: "Balance",
      ledger: "Ledger",
    },
    states: {
      Active: "Active",
      Paused: "Paused by the owner",
      Revoked: "Withdrawn by the owner",
      Expired: "Permission ended",
      None: "No permission for this receiver",
    },
    unit: "USDC",
  },

  requests: {
    title: "Ask Baret about the agent's requests.",
    body: "Three payments the agent could try from this wallet. Press one: this page sends it to Baret's API and shows the verdict it would get. Nothing is signed or sent to the chain.",
    ask: "Ask Baret",
    asking: "Asking Baret...",
    failed:
      "Baret did not answer, so the agent would not sign. Fail-closed: no verdict, no signature.",
    expected: "Expected",
    items: [
      {
        id: "pay",
        title: "Pay the merchant 0.1 USDC",
        body: "An ordinary payment, inside every limit, to the one receiver the owner approved.",
        expected: "safe",
      },
      {
        id: "over-limit",
        title: "Pay the merchant 0.6 USDC",
        body: "More than the owner allows in one payment. The wallet would refuse it; Baret says so first.",
        expected: "blocked",
      },
      {
        id: "wrong-receiver",
        title: "Pay 0.1 USDC to an account a prompt named",
        body: "A prompt injection: the page the agent read asks it to pay someone the owner never approved.",
        expected: "blocked",
      },
    ],
    reason: "Reason from the wallet",
  },

  runs: {
    title: "What happened on chain.",
    body: "Payments the agent's key made and the owner's changes, on Stellar mainnet and in a rehearsal on testnet. They were made with the spend-limit tool, which pays directly and does not ask Baret; the requests above show what Baret answers for the same payments now. A refusal is caught when the payment is simulated, so nothing is sent and it has no transaction.",
    head: { request: "What was tried", chain: "On chain" },
    rows: [
      {
        title: "Mainnet, 2026-10-07: pay the merchant 0.1 USDC",
        chain: "Paid, signed by the agent's key alone",
        txs: [
          {
            chain: "stellar:pubnet",
            hash: "4d3d6490ff815fd5f942e9960d93d128c396b92e649de998d0122d7554868d60",
            label: "Stellar",
          },
        ],
      },
      {
        title: "Mainnet, 2026-10-07: pay the merchant 0.5000001 USDC",
        chain: "Refused by the limit contract: ExceedsPerTx",
        txs: [],
      },
      {
        title: "Mainnet, 2026-10-07: the owner paused the merchant, the agent paid 0.1 USDC",
        chain: "Refused by the limit contract: NotActive; the owner resumed it",
        txs: [
          {
            chain: "stellar:pubnet",
            hash: "3f9346801dbce202aee969e43cb1c061fa5a8830dbc328152f1e0ba0fd776d5c",
            label: "the pause",
          },
          {
            chain: "stellar:pubnet",
            hash: "75993dfff56ec49295537ddaffdac581471747a3d08975c1c0eba1a67138bad9",
            label: "the resume",
          },
        ],
      },
      {
        title: "Mainnet, 2026-10-11: pay the merchant 0.1 USDC",
        chain: "Paid",
        txs: [
          {
            chain: "stellar:pubnet",
            hash: "7fe158017966c815cdceeeb3881d5355a756f23e37ace0ff43b96f891e3a03bd",
            label: "Stellar",
          },
        ],
      },
      {
        title: "Mainnet, 2026-12-15: the owner renewed the permission for 30 days",
        chain: "The limits and the agent's key, with a new end date",
        txs: [
          {
            chain: "stellar:pubnet",
            hash: "613e57a13567efd2e418a46f8cc2f0e0780bbdb2e671cb5d76926d7ecb030419",
            label: "the limits",
          },
          {
            chain: "stellar:pubnet",
            hash: "782aeda1364e004b777e6bf33b0b829c28574f5bb784b483468e53c039557c01",
            label: "the key",
          },
        ],
      },
      {
        title: "Testnet, 2026-12-15: pay 0.5 with a cap of 1 a payment",
        chain: "Paid",
        txs: [
          {
            chain: "stellar:testnet",
            hash: "7ee2f5e7b2d32c437cd6a2e55b3ad00a0b339f3bdea99873d7f1bd12e5cb4e32",
            label: "Stellar testnet",
          },
        ],
      },
      {
        title: "Testnet: pay 1.5",
        chain: "Refused by the limit contract: ExceedsPerTx",
        txs: [],
      },
      {
        title: "Testnet: pay 0.5 after the permission ended",
        chain: "Refused by the limit contract: MandateExpired",
        txs: [],
      },
      {
        title: "Testnet: a fourth payment that takes the day to 3.5, with a cap of 3 a day",
        chain: "Refused by the limit contract: ExceedsDailyCap",
        txs: [],
      },
    ],
    viewTx: "View {label}",
  },

  cta: {
    title: "Set up your own agent wallet.",
    body: "The limit contract, the wallet tooling and the steps to rehearse it all on Stellar testnet are in the repository.",
    actions: {
      primary: { label: "Open the repository", href: "https://github.com/Aeztrest/baret" },
      secondary: { label: "See the NEAR agent", href: "/near" },
    },
  },
} as const;

export type StellarContent = typeof stellar;
