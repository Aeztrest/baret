import { lookup as dnsLookup } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP, isIPv6, type LookupFunction } from "node:net";
import { type BindingDeps, checkSignedOffer, OfferRejected } from "@baret/chain-evm/offer-receipt";
import type { OfferChecker } from "@baret/engine";

/**
 * Checking an x402 seller's signed offer on Baret's side (TB.24b-2). Finding the site's key
 * means asking a host the caller names, so these requests are fenced: https on port 443,
 * public addresses only (checked on the address actually connected to, so a name that
 * resolves differently a second time gains nothing), no redirects, a small answer, a short
 * time. DNS records come from a resolver that validates DNSSEC: a forged answer for a
 * signed zone is no answer.
 */

const TIMEOUT_MS = 3_000;
const MAX_BYTES = 64 * 1024;
const DOH_URL = "https://cloudflare-dns.com/dns-query";

/** Addresses that are not public hosts (IANA special-purpose registries, RFC 6890). */
const NOT_PUBLIC = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  NOT_PUBLIC.addSubnet(net, bits, "ipv4");
}
/** The only IPv6 space given to hosts, less its documentation, Teredo and 6to4 parts. */
const GLOBAL_V6 = new BlockList();
GLOBAL_V6.addSubnet("2000::", 3, "ipv6");
for (const [net, bits] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const) {
  NOT_PUBLIC.addSubnet(net, bits, "ipv6");
}

export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 0) return false;
  if (!isIPv6(address)) return !NOT_PUBLIC.check(address, "ipv4");
  return GLOBAL_V6.check(address, "ipv6") && !NOT_PUBLIC.check(address, "ipv6");
}

/** Resolves a name for a connection, refusing it when any of its addresses is not public. */
export function publicLookup(resolve: typeof dnsLookup = dnsLookup): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, { ...options, all: true }, (err, found) => {
      if (err) return callback(err, "", 0);
      const first = found[0];
      if (!first || !found.every((a) => isPublicAddress(a.address))) {
        return callback(new Error(`${hostname} is not a public host`), "", 0);
      }
      if (options.all) return callback(null, found);
      callback(null, first.address, first.family);
    });
  };
}

/** A GET of a site's own document, fenced as above. Rejects on anything unusual. */
export function publicGet(url: string, lookup: LookupFunction = publicLookup()): Promise<Response> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    // A literal address skips the lookup, and no site is named by one.
    const host = u.hostname.replace(/^\[|\]$/g, "");
    if (u.protocol !== "https:" || u.port !== "" || u.username !== "" || isIP(host) !== 0) {
      reject(new Error("not a public https site"));
      return;
    }
    const req = request(
      u,
      {
        lookup,
        agent: false,
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status < 200 || status > 299) {
          res.destroy();
          reject(new Error(`the site answered ${status}`));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > MAX_BYTES) res.destroy(new Error("the answer is too large"));
          else chunks.push(c);
        });
        res.on("end", () => resolve(new Response(Buffer.concat(chunks), { status: 200 })));
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/** TXT records over HTTPS from a DNSSEC-validating resolver. */
export async function dohTxt(name: string, doFetch: typeof fetch = fetch): Promise<string[][]> {
  const url = new URL(DOH_URL);
  url.searchParams.set("name", name);
  url.searchParams.set("type", "TXT");
  const res = await doFetch(url, {
    headers: { accept: "application/dns-json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`the resolver answered ${res.status}`);
  const body = (await res.json()) as { Status?: unknown; Answer?: unknown };
  // 0: found. Anything else, a failed DNSSEC validation (2) included, is no record.
  if (body.Status !== 0 || !Array.isArray(body.Answer)) return [];
  return body.Answer.filter(
    (a: { type?: unknown; data?: unknown } | null) => a?.type === 16 && typeof a.data === "string",
  ).map((a: { data: string }) => {
    // "one" "two": the chunks of one record, quoted.
    const quoted = [...a.data.matchAll(/"((?:[^"\\]|\\.)*)"/g)];
    return quoted.length > 0
      ? quoted.map((m) => (m[1] as string).replace(/\\(.)/g, "$1"))
      : [a.data];
  });
}

/** The engine's check of a payment's signed offer: null when it vouches for the payment. */
export function offerChecker(
  deps: BindingDeps = {
    fetch: (url) => publicGet(String(url)),
    resolveTxt: (name) => dohTxt(name),
  },
): OfferChecker {
  return async (payment, sameAsset, now) => {
    const { signedOffer, requirements, origin } = payment;
    if (!signedOffer) return null;
    try {
      await checkSignedOffer(
        signedOffer,
        {
          scheme: requirements.scheme,
          network: (n) => n === requirements.network,
          asset: sameAsset,
          payTo: requirements.payTo,
          amount: requirements.amount,
        },
        origin,
        now,
        deps,
      );
      return null;
    } catch (err) {
      // Whatever went wrong, the offer was not shown to vouch for the payment.
      return err instanceof OfferRejected ? err.problem : "unchecked";
    }
  };
}
