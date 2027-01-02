import { useEffect } from "react";
import { analyticsAllowed, useAnalyticsAllowed } from "../consent/consent.js";
import { SITE_HOST } from "../site/hosts.js";
import { isTokenPath, projectKey } from "./privacy.js";

/**
 * Visitor analytics (ADR-0038). Nothing is loaded without the visitor's "Accept all", without
 * a project to send to (privacy.ts, `projectKey`), or on a page that carries a token. The rest of the site calls
 * `track` and `customer` without asking: they do nothing until all three hold.
 */
const HOST: string = import.meta.env.VITE_POSTHOG_HOST ?? "https://eu.i.posthog.com";

type Client = ReturnType<typeof import("./client.js").connect>;
type Event = "signed_in" | "api_key_created" | "subscribed";

let client: Promise<Client> | null = null;
/** Who is signed in, kept so that a yes given later still knows. */
let who: string | null = null;

const key = () => projectKey(import.meta.env.VITE_POSTHOG_KEY, window.location.hostname);
const wanted = () => key() !== "" && analyticsAllowed() && !isTokenPath(window.location.pathname);

/** Runs `use` with the tool, if it may run now and still may once it has loaded. */
function withClient(use: (client: Client) => void): void {
  if (!wanted()) return;
  client ??= import("./client.js").then(({ connect }) => {
    if (!wanted()) throw new Error("no longer wanted");
    const made = connect(key(), HOST);
    if (who !== null) made.identify(who);
    return made;
  });
  client.then(
    (made) => {
      if (wanted()) use(made);
    },
    // Blocked or offline: the site works without it, and the next call tries again.
    () => {
      client = null;
    },
  );
}

export const track = (event: Event, properties?: Record<string, string>): void =>
  withClient((c) => c.capture(event, properties));

/** The signed-in customer's account name, or null after signing out. */
export function customer(name: string | null): void {
  if (who === name) return;
  const before = who;
  who = name;
  if (name !== null) withClient((c) => c.identify(name));
  else if (before !== null) withClient((c) => c.reset());
}

/** What the tool leaves in the browser: its cookie on both addresses, and its storage. */
function sweep(): void {
  for (const part of document.cookie.split(";")) {
    const name = part.split("=")[0]?.trim() ?? "";
    if (!name.startsWith("ph_")) continue;
    for (const domain of ["", `; Domain=${SITE_HOST}`]) {
      // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is missing in browsers the site supports
      document.cookie = `${name}=; Path=/; Max-Age=0${domain}`;
    }
  }
  try {
    for (const store of [window.localStorage, window.sessionStorage]) {
      for (const key of Object.keys(store)) {
        if (key.startsWith("ph_") || key.startsWith("__ph_")) store.removeItem(key);
      }
    }
  } catch {
    // Storage blocked: there is nothing in it.
  }
}

function stop(): void {
  const running = client;
  sweep();
  void running?.then(
    (c) => {
      c.stopSessionRecording();
      c.opt_out_capturing();
      c.set_config({ disable_persistence: true });
      sweep();
    },
    () => {},
  );
}

function start(): void {
  withClient((c) => {
    if (!c.has_opted_out_capturing()) return;
    c.set_config({ disable_persistence: false });
    c.opt_in_capturing();
    c.startSessionRecording();
  });
}

export function useAnalytics(): void {
  const allowed = useAnalyticsAllowed();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `allowed` only says when to look again
  useEffect(() => {
    // Not `allowed`: on a prerendered page its first value is the server's no, whatever the
    // visitor said, and stopping on that would forget who they are.
    if (analyticsAllowed()) start();
    else stop();
  }, [allowed]);
}
