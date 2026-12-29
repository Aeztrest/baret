/**
 * /approve on apps/web: the page the approval e-mail opens (TB.24g-2b). The owner reads the
 * exact payment an agent asked for and approves or rejects it, once. The link's token is the
 * only credential; the page never shows it.
 */
export const approve = {
  meta: {
    description: "Approve or reject one payment an agent asked to make. Staging on testnets.",
  },

  title: "Approve a payment",
  loading: "Reading the request",
  ask: "Your agent wants to pay {amount} {asset} to {site}.",
  /** An asset Baret has no decimals for: the amount stays in base units. */
  rawAsset: "base units of {asset}",
  terms: {
    site: "Site",
    amount: "Amount",
    payTo: "Paid to",
    network: "Network",
    expires: "Decide by",
  },
  note: "Approving lets your agent pay exactly this, once, within 15 minutes. If you reject it or do nothing, it is not paid.",
  approve: "Hold to approve",
  sending: "Sending",
  confirm: "Yes, approve this payment",
  back: "Go back",
  reject: "Reject",

  outcome: {
    approved: "Approved. Your agent can pay this once, within 15 minutes.",
    rejected: "Rejected. Your agent will not pay this.",
    expired: "This request expired. Nothing was paid.",
    used: "This payment was approved and your agent has made it.",
    closed: "This request was already decided.",
    invalid: "This link is not valid. Open the latest approval e-mail from Baret.",
  },

  error: "Something went wrong. Try again.",
  action: { label: "Go to your account page", href: "/account" },
} as const;

export type ApproveContent = typeof approve;
