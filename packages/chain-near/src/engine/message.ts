import {
  type AdapterInput,
  type AdapterResult,
  type FindingDraft,
  InvalidRequestError,
  signInFindings,
  siteHost,
} from "@baret/core";
import type { NearMessage } from "./request.js";
import type { NearRpc } from "./rpc.js";

/**
 * A NEP-413 `signMessage` request (TB.4a). Nothing runs on chain when it is signed, but the
 * signature is worth something to its `recipient`:
 *
 *   - a site: the signature opens a session there, so the site must be the one the agent
 *     talks to, and the `callbackUrl` the signature is sent to must be that site too;
 *   - a contract: it may act on the message. NEAR Intents moves funds this way, with a JSON
 *     message anyone can submit. Baret does not read such a message, so it blocks.
 */

/** What an account id and a host name share: `app.near`, `app.com`. */
const ACCOUNT_SHAPE = /^(?=.{2,64}$)(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/;
const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)*(:\d+)?$/;

export async function analyzeNearMessage(
  input: AdapterInput,
  m: NearMessage,
  rpc: NearRpc,
): Promise<AdapterResult> {
  if (input.payment) throw new InvalidRequestError("a signed message makes no payment to check");
  const pin = await rpc.pin();
  const recipient = m.recipient.trim();
  const account = ACCOUNT_SHAPE.test(recipient) ? await rpc.viewAccount(recipient, pin.hash) : null;
  const origin = input.origin ?? null;
  const callback = m.callbackUrl === undefined ? null : siteHost(m.callbackUrl);
  // "My App" is a name, not the host "my".
  const site = /\s/.test(recipient) ? null : siteHost(recipient);
  const same = () => true; // NEP-413 names no account in the message.
  const drafts: FindingDraft[] = [];

  if (carriesIntents(m.message) || (account?.hasCode && isJson(m.message))) {
    drafts.push({ code: "SIGNATURE_NOT_UNDERSTOOD", values: {}, details: { recipient } });
  } else if (account || site === null || !HOST.test(site)) {
    // An account or a plain name: it cannot be compared with the site that asks.
    drafts.push({ code: "SIGNATURE_UNRECOGNISED", values: {}, details: { recipient } });
    if (callback !== null && origin !== null) {
      const to = { domain: callback, address: m.signer, uriHost: null };
      drafts.push(...signInFindings(to, m.signer, origin, same));
    }
  } else {
    const to = { domain: site, address: m.signer, uriHost: callback };
    drafts.push(...signInFindings(to, m.signer, origin, same));
  }
  return {
    drafts,
    estimatedChanges: [],
    allowances: [],
    sources: [{ name: "near-rpc", status: "ok" }],
    pinnedAt: { kind: "block", value: pin.height.toString() },
    simulation: "preflight",
    confidence: "medium",
  };
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const isJson = (text: string): boolean => {
  const v = parse(text);
  return typeof v === "object" && v !== null;
};

/** A NEAR Intents message, whoever it says it is for. */
function carriesIntents(text: string): boolean {
  const v = parse(text);
  return typeof v === "object" && v !== null && "intents" in v;
}
