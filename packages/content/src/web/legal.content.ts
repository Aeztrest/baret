/**
 * /privacy, /terms and /refunds on apps/web, written from what the code does (ADR-0016, ADR-0018,
 * ADR-0019, docs/architecture/api.md §6), for Google's OAuth consent screen and for the
 * developers who take keys. A lawyer has not read them yet (TASKS.md TP.13).
 *
 * Rules: every statement here must be true of the code. When the code changes what it keeps,
 * this page changes in the same PR.
 */

import { CONTROLLER } from "./kvkk.content.js";

const CONTACT = `mailto:${CONTROLLER.email}`;

export interface LegalSection {
  title: string;
  body: readonly string[];
}

export const legal = {
  contact: { label: CONTROLLER.email, href: CONTACT },

  privacy: {
    meta: {
      description:
        "What Baret collects when you use its API, sign in or visit usebaret.com, why, where it is kept and how to ask for it to be deleted.",
    },
    title: "Privacy policy",
    updated: "Last updated 30 December 2026",
    intro:
      "Baret checks blockchain transactions before they are signed. This page says what data that takes, what Baret keeps and what it does with it.",
    sections: [
      {
        title: "Who runs Baret",
        body: [
          `Baret is run by its founder, ${CONTROLLER.name} (GitHub: Aeztrest). A company is being formed, and this page will name it when it exists.`,
          `For any question about your data, write to ${CONTROLLER.email}.`,
        ],
      },
      {
        title: "When you call the API",
        body: [
          "Every call to /v1/analyze is kept: the request as sent and the answer, with the time and how long it took.",
          "With it Baret keeps the API key used, your IP address, your user agent and the page the call came from.",
          "A request holds what you send: a transaction, the addresses in it, a policy and optional payment details.",
          "For your own API keys, Baret also keeps a list of the x402 payments it allowed: site, payee, amount, network and time. It counts your limits with it and shows it on your dashboard.",
          "Baret counts how many checks each key makes a day and how they ended.",
          "Baret uses this to answer you, to count your usage against your plan, to find and fix wrong answers, and to learn which addresses and contracts are dangerous.",
          "When you ask for a verdict in plain words, a language model writes it. The model gets the decision and Baret's own sentences about it, never your request or an address.",
          "At Baret, only its owner can read these records.",
          "Addresses and contracts that checks flag may be shared or sold as threat data, with the codes that flagged them, how often and on which dates. That data never holds your request, your key, your IP address or your user agent.",
        ],
      },
      {
        title: "When you sign in",
        body: [
          "You can sign in with GitHub or with Google. From GitHub, Baret keeps your numeric user id, your username and your primary e-mail address if GitHub has verified it. From Google, it keeps your user id and your e-mail address.",
          "From GitHub, Baret asks to read your e-mail addresses and keeps only the primary verified one. Baret asks neither for anything else: no repositories, no contacts, no files.",
          "Your API keys are stored only as a fingerprint (SHA-256). A key is shown to you once and cannot be shown again.",
        ],
      },
      {
        title: "E-mail",
        body: [
          "Baret e-mails you once, when your account is created, at the e-mail address your sign-in provider verified.",
          "If you set an approval address on your account page, Baret first sends a link to confirm it. After that it gets two things only: requests to approve your agents' payments and, if you turn them on, alerts near a daily limit. You can remove it at any time.",
          "Baret sends no newsletters and no marketing, and never shares your e-mail address.",
        ],
      },
      {
        title: "Cookies and browser storage",
        body: [
          "Baret uses three necessary cookies. Two are set only when you choose to sign in: one keeps you signed in for up to 30 days, the other protects the sign-in itself for ten minutes.",
          "The third remembers your answer to the cookie question for 180 days, on usebaret.com and its subdomains.",
          "Optional cookies are for analytics. They are used only if you choose Accept all. Necessary only and Reject all both keep them off, and then no analytics runs at all. You can change your answer at any time under Cookie settings at the foot of the page.",
          "The site keeps your scroll position and the sign-in you used last in your browser. These never leave your browser.",
          "There is no advertising on usebaret.com, and your visit is not followed to other sites.",
        ],
      },
      {
        title: "Analytics, if you accept it",
        body: [
          "Baret uses PostHog to see where visitors come from, which pages they open, where they click and scroll, and where they get stuck. It is stored in PostHog's EU region, in Frankfurt.",
          "It records the page you are on, the site you came from, your browser, device, screen size, language and time zone. PostHog receives your IP address and works out your country and city from it.",
          "It also makes a recording of your visit: how the page looked and where the pointer went. What you type is hidden. On the dashboard every word is hidden too, and a new API key is left out completely.",
          "If you are signed in, your visits are linked to your account name: your GitHub username, or your e-mail address if you use Google.",
          "Pages opened from a Baret e-mail, to approve a payment or confirm an address, are never measured.",
          "Withdrawing your answer stops all of this at once and removes its cookies from your browser. What was collected before is deleted if you ask.",
        ],
      },
      {
        title: "Where it is kept",
        body: [
          "The API and its database run on Render, in Frankfurt. The website runs on Vercel. GitHub and Google handle the sign-in on their side. The language model runs on Cloudflare. E-mail is sent through Zoho ZeptoMail, from its EU data centre.",
          "When the API fails, a short report goes to Sentry: the kind of error, where in the code it happened, the chain and the request's id. It never holds your request, your addresses, your IP address or your key.",
          "These providers process data for Baret and keep their own server logs, under their own policies.",
        ],
      },
      {
        title: "How long it is kept",
        body: [
          "Accounts and keys are kept until you ask for them to be deleted.",
          "The record of an API call is deleted after 12 months. The IP address in it is erased after 90 days. A daily job does both.",
        ],
      },
      {
        title: "Public blockchain data",
        body: [
          "Transactions and addresses on public blockchains are public. Baret reads them to answer you, and keeping them does not make them private.",
        ],
      },
      {
        title: "Your rights",
        body: [
          "You can ask what Baret keeps about you, ask for it to be corrected, and ask for your account, keys and API call records to be deleted.",
          "Signing out ends your session at once. Revoking a key on your account page stops it at once.",
        ],
      },
      {
        title: "Changes",
        body: [
          "When this policy changes, the date at the top changes with it. A change in what Baret keeps is said here before it applies.",
        ],
      },
    ] satisfies readonly LegalSection[],
  },

  terms: {
    meta: {
      description:
        "The terms for using Baret's API, keys and website: accounts, limits and what a verdict does not promise.",
    },
    title: "Terms of service",
    updated: "Last updated 30 December 2026",
    intro:
      "These terms apply when you use Baret's API, take an API key or use usebaret.com. Using them means you accept these terms.",
    sections: [
      {
        title: "Who you agree with",
        body: [
          `Baret is run by ${CONTROLLER.name}, an individual in Turkey. These terms are between you and ${CONTROLLER.name}.`,
          `Write to ${CONTROLLER.email} for anything about them.`,
        ],
      },
      {
        title: "What Baret is today",
        body: [
          "Baret is an early service. It checks transactions on mainnets and testnets, and it has not been audited.",
          "It can change, slow down or stop at any time, and its data can be reset.",
        ],
      },
      {
        title: "A verdict is advice",
        body: [
          "Baret answers safe, caution or blocked with its reasons. A verdict is what Baret's checks found, not a promise about what a transaction will do.",
          "You decide what to sign. Baret is not responsible for a transaction you or your software signs.",
          "Treat any answer that is not a verdict, such as an error or a timeout, as blocked.",
        ],
      },
      {
        title: "Your keys",
        body: [
          "Keep your API keys secret. Anything done with your key counts as done by you.",
          "Revoke a key on your account page if you think someone else has it.",
        ],
      },
      {
        title: "Fair use",
        body: [
          "Each plan has a monthly limit, and every client has a limit per minute. Do not try to get around them, for example with many keys or accounts.",
          "Do not use Baret to attack others, to probe it for weaknesses without asking first, or to break any law.",
          "Baret may suspend a key or an account that breaks these terms.",
        ],
      },
      {
        title: "Paid plans",
        body: [
          "Paid plans are not on sale yet. When they are, a plan is paid each month in advance and renews until you cancel it.",
          "You can cancel at any time. The plan then stays open until the end of the month you paid for. The refund policy says when you get your money back.",
        ],
      },
      {
        title: "Data",
        body: ["What Baret keeps about your use, and how it uses it, is in the privacy policy."],
      },
      {
        title: "No warranty",
        body: [
          "Baret is provided as it is, without any warranty. As far as the law allows, Baret is not liable for any loss that comes from using it or from being unable to use it.",
        ],
      },
      {
        title: "Changes",
        body: [
          "These terms may change. The date at the top changes with them, and using Baret after a change means you accept it.",
        ],
      },
    ] satisfies readonly LegalSection[],
  },

  refunds: {
    meta: {
      description:
        "Baret's refund policy: your first payment for a paid plan back within 14 days, no reason needed, and how to cancel later.",
    },
    title: "Refund policy",
    updated: "Last updated 30 December 2026",
    intro:
      "If a paid plan is not for you, ask within 14 days of your first payment and you get all of it back. You do not have to say why.",
    sections: [
      {
        title: "Your first payment",
        body: [
          "You have 14 days from the day of your first payment for a plan. The refund is the full amount, even if you have used the plan.",
          "Your account goes back to the Free plan, and your keys keep working within its limits.",
        ],
      },
      {
        title: "Later months",
        body: [
          "You can cancel at any time and nothing more is charged. The plan stays open until the end of the month you paid for, and that month is not refunded.",
          "If you were charged by mistake, such as twice or after you cancelled, you get that payment back whenever you find it.",
        ],
      },
      {
        title: "How to ask",
        body: [
          `Write to ${CONTROLLER.email} from the e-mail address you paid with.`,
          "The money goes back to the payment method you used. How soon it shows depends on your bank.",
        ],
      },
      {
        title: "Your legal rights",
        body: [
          "This policy adds to the rights the law gives you where you live. It takes none of them away.",
        ],
      },
      {
        title: "Paid plans today",
        body: [
          "Paid plans are not on sale yet, and the Free plan costs nothing. This policy holds from the first sale.",
        ],
      },
    ] satisfies readonly LegalSection[],
  },
} as const;

export type LegalContent = typeof legal;
