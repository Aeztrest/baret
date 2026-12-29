import {
  type AdapterInput,
  type FindingDraft,
  InvalidRequestError,
  signInFindings,
  siteHost,
} from "@baret/core";
import { extractBaseAddress, type Transaction } from "@stellar/stellar-sdk";

/**
 * A SEP-10 challenge (TB.4a): a transaction that can never run (sequence number 0) whose
 * first `manageData` is named `<home domain> auth` and has the signing account as its
 * source. Signing it opens a session at that home domain.
 */
export interface SignInChallenge {
  account: string;
  homeDomain: string;
  /** The host that issued the challenge (`web_auth_domain`); null when it does not say. */
  webAuthDomain: string | null;
}

const NAME = /^(\S+) auth$/;

/** Reads a challenge; null for any transaction that is not one. */
export function signInChallenge(tx: Transaction): SignInChallenge | null {
  // Anything else than data entries, or a sequence number that can run, is a transaction.
  if (tx.sequence !== "0" || !tx.operations.every((op) => op.type === "manageData")) return null;
  const [first, ...rest] = tx.operations;
  if (first?.type !== "manageData" || !first.source) return null;
  const home = NAME.exec(first.name)?.[1];
  if (!home) return null;
  const web = rest.find((op) => op.type === "manageData" && op.name === "web_auth_domain");
  const value = web?.type === "manageData" ? web.value : undefined;
  return {
    account: first.source.startsWith("M") ? extractBaseAddress(first.source) : first.source,
    homeDomain: home.toLowerCase(),
    webAuthDomain: value ? new TextDecoder().decode(value).toLowerCase() : null,
  };
}

/**
 * The site may be the home domain or the host that issues its challenges: both name the
 * same service, and a server accepts only a challenge it signed itself.
 */
export function challengeFindings(
  c: SignInChallenge,
  user: string,
  input: AdapterInput,
): FindingDraft[] {
  if (input.payment) throw new InvalidRequestError("a sign-in challenge makes no payment to check");
  const origin = input.origin ?? null;
  const issuer =
    c.webAuthDomain !== null && origin !== null && siteHost(origin) === c.webAuthDomain;
  const domain = issuer ? (c.webAuthDomain as string) : c.homeDomain;
  return signInFindings(
    { domain, address: c.account, uriHost: null },
    user,
    origin,
    (a, b) => a === b,
  );
}
