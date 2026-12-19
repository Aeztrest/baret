/**
 * /account on apps/web: a developer signs in with GitHub and takes their own API keys
 * (TASKS.md TP.9, ADR-0018, ADR-0019: GitHub or Google). The API routes are /v1/auth/* and
 * /v1/account*.
 *
 * Rules this page keeps:
 *  - A new key is shown once, with a plain warning that it will not be shown again.
 *  - Only what the API returns is shown; no usage is invented.
 *  - Staging and testnets are said plainly.
 */
export const account = {
  meta: {
    // The page title is a literal in apps/web/src/routes.ts (scripts/route-heads.mjs reads it).
    description: "Sign in with GitHub and take your own Baret API keys. Staging on testnets.",
  },

  title: "Your API keys",
  loading: "Checking your session",

  signedOut: {
    body: "Sign in to create your keys and see what they use. Baret reads your GitHub name and verified e-mail, or your Google e-mail, nothing else.",
    actions: { github: "Sign in with GitHub", google: "Sign in with Google" },
    /** Beside the provider this browser last signed in with. */
    lastUsed: "Last used",
    /** While the browser goes to the provider. */
    opening: { github: "Opening GitHub", google: "Opening Google" },
  },

  unavailable: {
    body: "Sign-in is not open yet. Ask for a key on GitHub meanwhile.",
    action: {
      label: "Ask for a key on GitHub",
      href: "https://github.com/Aeztrest/baret/issues/new?title=API%20key%20request",
    },
  },

  /** By the `signin` query the API's callback adds after a failed sign-in. */
  signinFailed: {
    state: "The sign-in took too long or was started twice. Try again.",
    provider: "GitHub or Google did not confirm the sign-in. Try again.",
    store: "Baret could not open your session. Try again in a minute.",
  },

  signedIn: "Signed in as {name}",
  signOut: "Sign out",

  create: {
    title: "New key",
    label: "What is it for",
    placeholder: "My wallet, staging",
    action: "Create key",
    limit: "You hold {max} live keys, the most an account can. Revoke one to make another.",
    failed: "The key was not created. Try again.",
  },

  created: {
    title: "Your new key",
    body: "Copy it now. It is shown once and Baret keeps only its fingerprint.",
    copy: { label: "Copy the key", done: "Copied" },
    dismiss: "I copied it",
  },

  keys: {
    title: "Keys",
    empty: "No keys yet.",
    plan: "{plan} plan",
    month: "{used} checks this month",
    created: "Created {date}",
    revoked: "Revoked {date}",
    revoke: "Revoke",
    confirm: "Revoke for good",
    cancel: "Keep it",
  },

  /** Where approval requests for the agents' payments go (TB.24g-2). */
  approvalEmail: {
    title: "Approval e-mail",
    body: "When an agent asks to pay more than the amount you approve yourself, Baret e-mails you here and holds the payment until you decide.",
    current: "Approval requests go to {email}.",
    none: "No address yet. Payments above your approval amount stay blocked until you set one.",
    label: "E-mail address",
    placeholder: "you@example.com",
    action: "Send confirmation link",
    change: "Use another address",
    remove: "Remove",
    sent: "Baret sent a link to {email}. Open it within 24 hours to confirm the address.",
    invalid: "That is not an e-mail address.",
    tooMany: "Three links were sent in the last hour. Try again later.",
    unavailable: "E-mail is not set up on this deployment yet.",
    failed: "The link was not sent. Try again.",
  },

  /** /account/confirm-email, opened from the confirmation e-mail. */
  confirmEmail: {
    title: "Confirm your approval e-mail",
    working: "Confirming",
    done: "{email} now gets your approval requests.",
    invalid: "This link is used, expired or not valid. Ask for a new one on your account page.",
    error: "Something went wrong. Reload the page.",
    action: { label: "Go to your account page", href: "/account" },
  },

  howTo: {
    body: "Send the key in the x-api-key header. The API docs show a first request.",
    action: { label: "Read the API docs", href: "/docs" },
  },

  notice: "Keys work on the staging API, which serves testnets and is not audited.",
  error: "Something went wrong. Reload the page.",
} as const;

export type AccountContent = typeof account;
