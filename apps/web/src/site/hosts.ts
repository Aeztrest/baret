import { routes } from "../routes.js";

/**
 * One build, two addresses (ADR-0030): the public site on usebaret.com and the customer's
 * dashboard on app.usebaret.com. vercel.json redirects a page asked for on the wrong one;
 * hosts.test.ts keeps the two lists the same.
 */
export const SITE_HOST = "usebaret.com";
export const APP_HOST = "app.usebaret.com";

const APP_PATHS: readonly string[] = [
  routes.account.path,
  routes.confirmEmail.path,
  routes.approve.path,
];

export const isAppPath = (path: string): boolean =>
  APP_PATHS.includes(path.replace(/\/+$/, "") || "/");

/** Whether `path` is served by the other address. Never on localhost or a preview. */
export function onOtherHost(host: string, path: string): boolean {
  if (host === SITE_HOST) return isAppPath(path);
  return host === APP_HOST && !isAppPath(path);
}

/**
 * A link to the other address must load a document, not a client-side page: the session
 * cookie belongs to one host. The click is kept from the router, so the browser follows the
 * link itself (a new tab, a middle click and the keyboard included) and the host redirects.
 */
export function keepHostsApart(): void {
  document.addEventListener(
    "click",
    (event) => {
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      if (!link || link.origin !== window.location.origin) return;
      if (onOtherHost(window.location.hostname, link.pathname)) event.stopPropagation();
    },
    true,
  );
}
