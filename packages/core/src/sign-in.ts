import type { FindingDraft } from "./adapters.js";

/**
 * A sign-in message (EIP-4361 "Sign-In with Ethereum", CAIP-122 "Sign-In with X"), as far as
 * its security rests on it: which site it is for and which account signs.
 */
export interface SignInMessage {
  /** The authority the message says it is for (host, and port when given), lower-cased. */
  domain: string;
  /** The account line, as written. */
  address: string;
  /** The `URI:` field's authority, lower-cased; null when absent or not a URL. */
  uriHost: string | null;
}

const HEADER =
  /^(?:[a-z][a-z0-9+.-]*:\/\/)?(\S+) wants you to sign in with your .+ account:\r?\n(\S+)/;

/** Parses the fields that matter; null when the text is not a sign-in message. */
export function parseSignInMessage(text: string): SignInMessage | null {
  const head = HEADER.exec(text.trimStart());
  if (!head?.[1] || !head[2]) return null;
  const uri = /^URI: (\S+)\s*$/m.exec(text)?.[1];
  return { domain: head[1].toLowerCase(), address: head[2], uriHost: hostOf(uri) };
}

function hostOf(url: string | undefined): string | null {
  if (!url) return null;
  // `host` keeps a non-default port, as the message's domain does.
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#\s]+)/i.exec(url);
  return m?.[1] ? m[1].replace(/^[^@]*@/, "").toLowerCase() : null;
}

/** The host (and port) of a URL or of a bare `host/path`, lower-cased; null when there is none. */
export function siteHost(text: string): string | null {
  return hostOf(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
}

/**
 * TB.4: a sign-in message signed for a site other than the one the agent talks to hands
 * that site a session as the user (the x402 SDK finding, 2026-10). `origin` is the request's
 * `origin`; `sameAccount` is the family's address equality.
 */
export function signInFindings(
  message: SignInMessage,
  signer: string,
  origin: string | null,
  sameAccount: (a: string, b: string) => boolean,
): FindingDraft[] {
  const out: FindingDraft[] = [];
  if (!sameAccount(message.address, signer)) {
    out.push({
      code: "SIGN_IN_ACCOUNT_MISMATCH",
      values: { expected: signer, actual: message.address },
    });
  }
  if (origin === null) {
    out.push({ code: "SIGN_IN_ORIGIN_UNKNOWN", values: { expected: message.domain } });
    return out;
  }
  const site = hostOf(origin);
  const claimed = [message.domain, ...(message.uriHost ? [message.uriHost] : [])];
  const other = claimed.find((h) => h !== site);
  if (other !== undefined) {
    out.push({
      code: "SIGN_IN_DOMAIN_MISMATCH",
      values: { origin: site ?? origin, expected: other },
    });
  }
  return out;
}
