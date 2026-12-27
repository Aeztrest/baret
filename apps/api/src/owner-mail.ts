import { getChain } from "@baret/chains";
import { email } from "@baret/content";
import { fromBaseUnits } from "@baret/core";
import type { Approval } from "@baret/store";
import type { ApprovalNotice, ApprovalNotifier } from "./approvals.js";
import type { CapAlert } from "./cap-alert.js";

/**
 * E-mail to owners (TB.24g-2): confirming the approval address, and the approval request
 * itself. Words come from @baret/content; this file only fills and wraps them. Delivery is
 * ZeptoMail's HTTP API: SMTP is closed on the free Render plan.
 */

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Sends one e-mail; throws when it was not accepted. */
export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/** ZeptoMail's send endpoint for EU accounts. */
export const ZEPTOMAIL_EU_URL = "https://api.zeptomail.eu/v1.1/email";

export function zeptoMailer(o: {
  token: string;
  from: string;
  url?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}): Mailer {
  // The panel shows the key with or without its scheme word; send it with.
  const auth = o.token.startsWith("Zoho-enczapikey ") ? o.token : `Zoho-enczapikey ${o.token}`;
  const doFetch = o.fetch ?? fetch;
  return {
    async send(mail) {
      const res = await doFetch(o.url ?? ZEPTOMAIL_EU_URL, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          authorization: auth,
        },
        body: JSON.stringify({
          from: { address: o.from, name: "Baret" },
          to: [{ email_address: { address: mail.to } }],
          subject: mail.subject,
          textbody: mail.text,
          htmlbody: mail.html,
        }),
        signal: AbortSignal.timeout(o.timeoutMs ?? 10_000),
      });
      if (!res.ok) {
        // The body names the error; it never holds the key.
        const why = (await res.text().catch(() => "")).slice(0, 300);
        throw new Error(`the mail service answered ${res.status}: ${why}`);
      }
    },
  };
}

const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);

const htmlText = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** One e-mail: paragraphs, an optional table of terms, one button, the closing lines. */
function compose(p: {
  to: string;
  subject: string;
  lines: readonly string[];
  terms?: readonly [string, string][];
  action: { label: string; url: string };
  after: readonly string[];
}): Mail {
  const text = [
    ...p.lines,
    ...(p.terms ? ["", ...p.terms.map(([k, v]) => `${k}: ${v}`)] : []),
    "",
    `${p.action.label}: ${p.action.url}`,
    "",
    ...p.after,
    "",
    email.footer,
  ].join("\n");
  const para = (s: string) => `<p style="margin:0 0 12px">${htmlText(s)}</p>`;
  const table = p.terms
    ? `<table style="border-collapse:collapse;margin:0 0 16px">${p.terms
        .map(
          ([k, v]) =>
            `<tr><td style="padding:2px 16px 2px 0;color:#666">${htmlText(k)}</td><td style="padding:2px 0;font-family:monospace">${htmlText(v)}</td></tr>`,
        )
        .join("")}</table>`
    : "";
  const html = `<!doctype html><html><body style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#111;max-width:560px">${p.lines
    .map(para)
    .join(
      "",
    )}${table}<p style="margin:16px 0"><a href="${htmlText(p.action.url)}" style="display:inline-block;padding:10px 16px;background:#111;color:#fff;text-decoration:none;border-radius:6px">${htmlText(p.action.label)}</a></p>${p.after
    .map(para)
    .join(
      "",
    )}<p style="margin:24px 0 0;color:#666;font-size:13px">${htmlText(email.footer)}</p></body></html>`;
  return { to: p.to, subject: p.subject, text, html };
}

/** The one e-mail a new account gets. */
export function welcomeMail(to: string, account: string, siteUrl: string): Mail {
  const w = email.welcome;
  return compose({
    to,
    subject: w.subject,
    lines: w.lines.map((l: string) => fill(l, { account })),
    action: { label: w.action, url: `${siteUrl}/account` },
    after: [w.ignore],
  });
}

/** The confirmation link's e-mail. The token goes in the URL fragment: never to a server log. */
export function confirmMail(to: string, account: string, siteUrl: string, token: string): Mail {
  const c = email.confirm;
  return compose({
    to,
    subject: c.subject,
    lines: c.lines.map((l: string) => fill(l, { account })),
    action: { label: c.action, url: `${siteUrl}/account/confirm-email#${token}` },
    after: [c.ignore],
  });
}

/** An amount in the asset's own units when Baret knows the asset, else base units. */
export function assetAmount(chainId: string, asset: string, amount: string) {
  const chain = getChain(chainId);
  const same = (a?: { id: string } | null) => a?.id.toLowerCase() === asset.toLowerCase();
  const meta = [chain?.usdc, chain?.nativeAsset].find(same);
  return meta
    ? { amount: fromBaseUnits(amount, meta.decimals), asset: meta.symbol }
    : { amount, asset: fill(email.approval.rawAsset, { asset }) };
}

export function approvalMail(
  to: string,
  approval: Approval,
  keyLabel: string,
  siteUrl: string,
  token: string,
): Mail {
  const a = email.approval;
  const t = approval.terms;
  const { amount, asset } = assetAmount(t.chain, t.asset, t.amount);
  const site = new URL(t.origin).host;
  const values = { amount, asset, site, key: keyLabel };
  return compose({
    to,
    subject: fill(a.subject, values),
    lines: a.lines.map((l: string) => fill(l, values)),
    terms: [
      [a.terms.site, t.origin],
      [a.terms.amount, `${amount} ${asset}`],
      [a.terms.payTo, t.payTo],
      [a.terms.network, getChain(t.chain)?.name ?? t.chain],
      [a.terms.expires, `${approval.expiresAt.toISOString().slice(0, 16).replace("T", " ")} UTC`],
    ],
    action: { label: a.action, url: `${siteUrl}/approve#${token}` },
    after: [a.note, a.ignore],
  });
}

/** Spending nears the owner's daily cap (TB.24g-4). Carries no token: nothing to decide. */
export function capAlertMail(to: string, alert: CapAlert, siteUrl: string): Mail {
  const c = email.capAlert;
  const spent = assetAmount(alert.chain, alert.asset, alert.spent);
  const cap = assetAmount(alert.chain, alert.asset, alert.cap);
  const cap0 = BigInt(alert.cap);
  const percent = cap0 === 0n ? "100" : ((BigInt(alert.spent) * 100n) / cap0).toString();
  const values = {
    key: alert.keyLabel,
    percent,
    spent: spent.amount,
    cap: cap.amount,
    asset: cap.asset,
  };
  return compose({
    to,
    subject: fill(c.subject, values),
    lines: c.lines.map((l: string) => fill(l, values)),
    terms: [
      [c.terms.spent, `${spent.amount} ${spent.asset}`],
      [c.terms.cap, `${cap.amount} ${cap.asset}`],
      [c.terms.network, getChain(alert.chain)?.name ?? alert.chain],
    ],
    action: { label: c.action, url: `${siteUrl}/account` },
    after: [c.note],
  });
}

/** Mails the alert to the key's owner; throws OwnerUnreachableError with no confirmed address. */
export function capAlertNotifier(o: {
  mailer: Mailer;
  siteUrl: string;
  ownerEmail: (keyId: string) => Promise<string | null>;
}): (alert: CapAlert) => Promise<void> {
  return async (alert) => {
    const to = await o.ownerEmail(alert.keyId);
    if (!to) throw new OwnerUnreachableError("the key's owner has confirmed no approval address");
    await o.mailer.send(capAlertMail(to, alert, o.siteUrl));
  };
}

/**
 * The approval notifier: mails the key's owner at their confirmed address. A key with no
 * confirmed address (or no account) cannot be approved: it throws, and the request lapses.
 */
export function emailNotifier(o: {
  mailer: Mailer;
  siteUrl: string;
  ownerEmail: (keyId: string) => Promise<string | null>;
}): ApprovalNotifier {
  return {
    async notify({ approval, keyLabel, token }: ApprovalNotice) {
      const to = await o.ownerEmail(approval.keyId);
      if (!to) throw new OwnerUnreachableError("the key's owner has confirmed no approval address");
      await o.mailer.send(approvalMail(to, approval, keyLabel, o.siteUrl, token));
    },
  };
}

export class OwnerUnreachableError extends Error {
  override name = "OwnerUnreachableError";
}
