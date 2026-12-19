/**
 * The e-mails Baret sends (TB.24g-2). Plain strings with {placeholders}; the API fills them
 * and wraps them in its own minimal HTML. Every e-mail says what it is for and what to do
 * if the reader did not ask for it: a link in it is the only way to act on it.
 */

export const email = {
  /** Sent once, when an account is created, to the e-mail the sign-in provider verified. */
  welcome: {
    subject: "Welcome to Baret",
    lines: [
      "Your Baret account {account} is ready.",
      "Baret checks a transaction, a signature or an x402 payment before it is signed, and says safe, caution or blocked with the reasons.",
      "Create an API key on your account page to start. Baret runs on testnets for now.",
    ],
    action: "Open your account page",
    ignore:
      "You get this e-mail once, because you signed in to usebaret.com. If that was not you, sign in with the same account and revoke its keys.",
  },

  /** Sent to an address an account wants approval requests at. */
  confirm: {
    subject: "Confirm your Baret approval address",
    lines: [
      "The Baret account {account} wants to send payment approvals to this address.",
      "Open this link to confirm it. The link works once, for 24 hours:",
    ],
    action: "Confirm this address",
    ignore:
      "If you did not ask for this, ignore this e-mail. Nothing changes until the link is opened.",
  },

  /** Sent to the owner when an agent asks to pay above their approval threshold. */
  approval: {
    subject: "Approve a payment of {amount} {asset} to {site}?",
    lines: [
      "Your agent ({key}) wants to pay {amount} {asset} to {site}.",
      "That is above the amount you approve yourself, so Baret is holding the payment.",
    ],
    terms: {
      site: "Site",
      amount: "Amount",
      payTo: "Paid to",
      network: "Network",
      expires: "Decide by",
    },
    /** An asset Baret has no decimals for: the amount stays in base units. */
    rawAsset: "base units of {asset}",
    action: "Review and decide",
    note: "Approving pays exactly this, once. If you do nothing, the payment is not made.",
    ignore:
      "Do not forward this e-mail: anyone with the link can decide. If you did not expect it, reject the payment and revoke the key on your account page.",
  },

  footer: "Baret, usebaret.com",
} as const;

export type EmailContent = typeof email;
