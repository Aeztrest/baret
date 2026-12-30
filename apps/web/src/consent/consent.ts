import { useSyncExternalStore } from "react";
import { SITE_HOST } from "../site/hosts.js";

/**
 * The visitor's answer to the cookie question. It lives in a cookie, not in localStorage,
 * because usebaret.com and app.usebaret.com are two origins and the question is asked once.
 *
 * An optional script asks `analyticsAllowed()` before it loads. Only "all" allows it: no
 * answer, an unreadable cookie and an answer to an older question all count as no.
 */
export const CHOICES = ["all", "necessary", "none"] as const;
export type Choice = (typeof CHOICES)[number];

const NAME = "baret_consent";
/** Raise it when what "all" covers changes (a new tool, a new purpose): everybody is asked again. */
const VERSION = "1";
const MAX_AGE = 180 * 86_400;

export function parseConsent(cookies: string): Choice | null {
  for (const part of cookies.split(";")) {
    const [name, value] = part.trim().split("=");
    if (name !== NAME) continue;
    const [version, choice] = (value ?? "").split(".");
    return version === VERSION ? (CHOICES.find((c) => c === choice) ?? null) : null;
  }
  return null;
}

export function consentCookie(choice: Choice, host: string, secure: boolean): string {
  const shared = host === SITE_HOST || host.endsWith(`.${SITE_HOST}`);
  return [
    `${NAME}=${VERSION}.${choice}`,
    "Path=/",
    `Max-Age=${MAX_AGE}`,
    "SameSite=Lax",
    ...(shared ? [`Domain=${SITE_HOST}`] : []),
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

// Kept in memory too: with cookies blocked, the answer still holds until the page is left.
let answer: Choice | null | undefined;
let reopened = false;
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};

function current(): Choice | null {
  if (answer === undefined) answer = parseConsent(document.cookie);
  return answer;
}

export const analyticsAllowed = (): boolean => current() === "all";

export function choose(choice: Choice): void {
  answer = choice;
  reopened = false;
  // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is missing in browsers the site supports
  document.cookie = consentCookie(choice, location.hostname, location.protocol === "https:");
  changed();
}

/** "Cookie settings" in the footer: an answer can be changed as easily as it was given. */
export function reopenConsent(): void {
  reopened = true;
  changed();
}

type Panel = "closed" | "first" | "reopened";

function panel(): Panel {
  if (reopened) return "reopened";
  return current() === null ? "first" : "closed";
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Closed while prerendering: the answer is known only in the browser. */
export const useConsentPanel = (): Panel =>
  useSyncExternalStore(subscribe, panel, () => "closed" as const);

/** `analyticsAllowed` for a component that must hear a change of mind. */
export const useAnalyticsAllowed = (): boolean =>
  useSyncExternalStore(subscribe, analyticsAllowed, () => false);

/** For tests: forgets what this page load remembers. */
export function resetConsent(): void {
  answer = undefined;
  reopened = false;
  changed();
}
