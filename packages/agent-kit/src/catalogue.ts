import type { PaymentRequirements } from "@baret/guard";

/**
 * Paying a service found in an x402 catalogue (TB.24i). A catalogue (Coinbase's Bazaar and
 * others with the same answer) is filled by the sellers themselves, so it proves nothing
 * about a seller. It does say what the agent chose by: a 402 that asks for another payee
 * or a higher price than the listing is not the service that was chosen, and a price far
 * above what other sellers ask for the same thing is the honeypot pattern, where a call
 * costs a thousand times the usual.
 */

/** Coinbase's catalogue; any other must answer the same way (`resources`, each with `accepts`). */
export const DEFAULT_CATALOGUE = "https://api.cdp.coinbase.com/platform/v2/x402/discovery/search";

/** One service as a catalogue lists it. */
export interface CatalogueListing {
  /** The URL the service is requested at. */
  resource: string;
  /** Its payment entries, as in a 402. */
  accepts: readonly unknown[];
}

/** What the agent found, for `payX402` to hold the 402 against. */
export interface FoundListing {
  /** The listing being paid. */
  listing: CatalogueListing;
  /** The other results of the same search, to compare the price with. */
  others?: readonly CatalogueListing[];
  /** The most the price may be, as a multiple of the others' median. Default 10. */
  maxTimesMedian?: number;
}

export interface ListingCheck {
  /** The price the catalogue names in the asset paid, in base units. */
  listedAmount: string;
  /**
   * The other sellers' median price in the same asset; null when fewer than
   * `MIN_SELLERS` sell in it, so nothing can be said about the price.
   */
  medianAmount: string | null;
  /** How many other sellers the median is of. */
  sellers: number;
}

export type ListingProblem = "not-listed" | "payee" | "price" | "outlier";

/** The 402 is not what the catalogue listed. */
export class ListingRejected extends Error {
  constructor(
    public readonly problem: ListingProblem,
    message: string,
  ) {
    super(message);
    this.name = "ListingRejected";
  }
}

/** The fewest other sellers a median is worth reading from. */
export const MIN_SELLERS = 3;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * Holds the 402's terms against the listing the agent chose. `read` turns a catalogue
 * entry into payment terms, or null when the wallet cannot pay it. Fail-closed: a listing
 * that names no price in the asset paid cannot confirm the 402, so it is refused.
 */
export function checkListing(
  url: string,
  asked: PaymentRequirements,
  found: FoundListing,
  read: (accept: unknown) => PaymentRequirements | null,
): ListingCheck {
  const at = placeOf(url);
  if (at === null || placeOf(found.listing.resource) !== at) {
    throw new ListingRejected("not-listed", `the listing is for ${found.listing.resource}`);
  }
  const termsOf = (listing: CatalogueListing) =>
    listing.accepts
      .map(read)
      .filter((r): r is PaymentRequirements => r !== null)
      .filter((r) => same(r.asset, asked.asset) && r.scheme === asked.scheme);
  const listed = termsOf(found.listing);
  if (listed.length === 0) {
    throw new ListingRejected(
      "not-listed",
      `the listing names no ${asked.scheme} price in ${asked.asset}`,
    );
  }
  const fromPayee = listed.filter((r) => same(r.payTo, asked.payTo));
  if (fromPayee.length === 0) {
    throw new ListingRejected(
      "payee",
      `the 402 pays ${asked.payTo}, the catalogue lists ${listed[0]?.payTo}`,
    );
  }
  const amount = BigInt(asked.amount);
  // Several entries for one payee: the 402 may be any of them.
  const listedAmount = sorted(fromPayee.map((r) => BigInt(r.amount))).at(-1) as bigint;
  if (amount > listedAmount) {
    throw new ListingRejected(
      "price",
      `the 402 asks ${amount}, the catalogue lists ${listedAmount}`,
    );
  }

  // One price per seller, its lowest: one seller with many listings must not set the
  // median, and neither may this one, under its site or its payee.
  const sellers: { site: string; payTo: string; amount: bigint }[] = [];
  const own = originOf(url);
  for (const other of found.others ?? []) {
    const site = originOf(other.resource);
    if (site === null || site === own) continue;
    for (const r of termsOf(other)) {
      if (same(r.payTo, asked.payTo)) continue;
      const known = sellers.find((s) => s.site === site || same(s.payTo, r.payTo));
      const price = BigInt(r.amount);
      if (!known) sellers.push({ site, payTo: r.payTo, amount: price });
      else if (price < known.amount) known.amount = price;
    }
  }
  if (sellers.length < MIN_SELLERS) {
    return { listedAmount: `${listedAmount}`, medianAmount: null, sellers: sellers.length };
  }
  const prices = sorted(sellers.map((s) => s.amount));
  // The lower middle of an even count: the stricter of the two.
  const median = prices[Math.floor((prices.length - 1) / 2)] as bigint;
  const times = found.maxTimesMedian ?? 10;
  if (!(times > 0)) throw new RangeError("maxTimesMedian must be above 0");
  if (Number(amount) > Number(median) * times) {
    throw new ListingRejected(
      "outlier",
      `the price ${amount} is over ${times} times the median of ${prices.length} other sellers (${median})`,
    );
  }
  return { listedAmount: `${listedAmount}`, medianAmount: `${median}`, sellers: prices.length };
}

/**
 * Searches a catalogue. The words go to that catalogue's operator. Entries that are not
 * listings are left out; an answer that is not a catalogue's is an error.
 */
export async function searchCatalogue(
  query: string,
  options: { catalogue?: string; fetch?: typeof fetch } = {},
): Promise<CatalogueListing[]> {
  const url = new URL(options.catalogue ?? DEFAULT_CATALOGUE);
  url.searchParams.set("query", query);
  url.searchParams.set("limit", "20");
  const res = await (options.fetch ?? fetch)(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`the catalogue answered ${res.status}`);
  const body = (await res.json()) as { resources?: unknown } | null;
  if (!Array.isArray(body?.resources)) throw new Error("the answer is not a catalogue's");
  return body.resources.filter(
    (r): r is CatalogueListing =>
      typeof r?.resource === "string" && placeOf(r.resource) !== null && Array.isArray(r.accepts),
  );
}

/** The listing for `url` among search results, with the rest to compare it with; null: not there. */
export function findListing(
  url: string,
  results: readonly CatalogueListing[],
): FoundListing | null {
  const at = placeOf(url);
  const listing = results.find((r) => at !== null && placeOf(r.resource) === at);
  return listing ? { listing, others: results.filter((r) => r !== listing) } : null;
}

function sorted(values: bigint[]): bigint[] {
  return values.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Where a service is, without the query: that carries the agent's own input. */
function placeOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.origin === "null" ? null : u.origin + u.pathname;
  } catch {
    return null;
  }
}

function originOf(url: string): string | null {
  const place = placeOf(url);
  return place === null ? null : new URL(place).origin;
}
