import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type EvmChainClient, evmWallet, localSigner } from "@baret/chain-evm/wallet";
import type { Verdict } from "@baret/guard";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type CatalogueListing,
  type FoundListing,
  findListing,
  searchCatalogue,
} from "./catalogue.js";
import { main } from "./cli.js";
import { payX402, X402ListingError } from "./x402.js";

const CHAIN = "eip155:10143";
const NOW = 1_800_000_000;
// A throwaway key for signatures in tests; it holds nothing anywhere.
const KEY = `0x${"1".repeat(64)}` as const;
const USDC = "0x534b2f3A21130d7a60830c2Df862319e593943A3";
const OTHER_TOKEN = "0x00000000000000000000000000000000000000d7";
const URL_ = "https://shop.example/weather?city=izmir";

const account = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const SHOP = account(0x22);

const entry = (amount: string, payTo = SHOP, asset = USDC) => ({
  scheme: "exact",
  network: CHAIN,
  amount,
  payTo,
  asset,
  maxTimeoutSeconds: 60,
  extra: { name: "USDC", version: "2" },
});
const listing = (resource: string, ...accepts: unknown[]): CatalogueListing => ({
  resource,
  accepts,
});
/** `n` other sellers, each on its own site and account, asking `price`. */
const sellers = (n: number, price: string) =>
  Array.from({ length: n }, (_, i) =>
    listing(`https://s${i}.example/weather`, entry(price, account(0x100 + i))),
  );

function verdict(): Verdict {
  return {
    decision: "safe",
    findings: [],
    firedRules: [],
    suggestions: [],
    confidence: "high",
    estimatedChanges: [],
    allowances: [],
    sources: [],
    chain: CHAIN,
    pinnedAt: { kind: "block", value: "1" },
    expiresAt: Math.floor(Date.now() / 1000) + 60,
    meta: {
      requestId: "r",
      engineVersion: "0.2.0",
      adapterVersion: "0.2.0",
      simulation: "trace",
      analyzedAt: "2027-01-15T08:00:00.000Z",
    },
  };
}

function seller(asked: unknown) {
  const sent: string[] = [];
  const fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const paid = new Headers(init?.headers).get("payment-signature");
    if (paid) {
      sent.push(paid);
      return new Response("ok");
    }
    const h = Buffer.from(JSON.stringify({ x402Version: 2, accepts: [asked] })).toString("base64");
    return new Response("{}", { status: 402, headers: { "payment-required": h } });
  }) as typeof globalThis.fetch;
  return { fetch, sent };
}

async function pay(asked: unknown, found: FoundListing) {
  const { fetch, sent } = seller(asked);
  const evaluate = vi.fn(async () => ({ ...verdict(), expiresAt: NOW + 30 }));
  const result = await payX402(URL_, {
    wallet: evmWallet({
      chain: CHAIN,
      signer: localSigner(KEY),
      client: {} as unknown as EvmChainClient,
    }),
    fetch,
    now: () => NOW,
    guard: { evaluate },
    found,
  }).catch((e: unknown) => e);
  return { result, sent, evaluate };
}

async function refused(asked: unknown, found: FoundListing) {
  const { result, sent, evaluate } = await pay(asked, found);
  expect(result).toBeInstanceOf(X402ListingError);
  expect(sent).toHaveLength(0);
  expect(evaluate).not.toHaveBeenCalled();
  return (result as X402ListingError).problem;
}

describe("payX402: a service found in a catalogue (TB.24i)", () => {
  const listed = listing("https://shop.example/weather", entry("2000"));

  it("pays what the listing names, and says how the price compares", async () => {
    const { result, sent } = await pay(entry("2000"), {
      listing: listed,
      others: sellers(4, "1000"),
    });
    expect(sent).toHaveLength(1);
    expect(result).toMatchObject({
      listing: { listedAmount: "2000", medianAmount: "1000", sellers: 4 },
    });
  });

  it("refuses another payee, and a higher price, than the listing's", async () => {
    expect(await refused(entry("2000", account(0x33)), { listing: listed })).toBe("payee");
    expect(await refused(entry("2001"), { listing: listed })).toBe("price");
    expect((await pay(entry("1500"), { listing: listed })).sent).toHaveLength(1);
  });

  it("refuses a listing that does not cover the payment", async () => {
    const elsewhere = listing("https://shop.example/news", entry("2000"));
    expect(await refused(entry("2000"), { listing: elsewhere })).toBe("not-listed");
    const otherAsset = listing("https://shop.example/weather", entry("2000", SHOP, OTHER_TOKEN));
    expect(await refused(entry("2000"), { listing: otherAsset })).toBe("not-listed");
  });

  it("refuses a listed price far above the other sellers'", async () => {
    const honeypot = listing("https://shop.example/weather", entry("1000000000"));
    const others = sellers(3, "1000");
    expect(await refused(entry("1000000000"), { listing: honeypot, others })).toBe("outlier");
    const tenTimes = listing("https://shop.example/weather", entry("10000"));
    expect((await pay(entry("10000"), { listing: tenTimes, others })).sent).toHaveLength(1);
    expect(await refused(entry("10000"), { listing: tenTimes, others, maxTimesMedian: 9 })).toBe(
      "outlier",
    );
  });

  it("counts a seller once, and never itself", async () => {
    const many = [
      // One site with many listings, one account behind two sites, and the shop's own.
      ...[1, 2, 3].map((i) => listing(`https://a.example/${i}`, entry("900000", account(1)))),
      listing("https://b.example/x", entry("900000", account(2))),
      listing("https://c.example/x", entry("900000", account(2))),
      listing("https://shop.example/other", entry("900000", account(3))),
      listing("https://d.example/x", entry("900000", SHOP)),
    ];
    const { result } = await pay(entry("2000"), { listing: listed, others: many });
    expect(result).toMatchObject({ listing: { medianAmount: null, sellers: 2 } });
  });
});

describe("the catalogue", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads listings, drops what is not one, and finds a service whatever its query", async () => {
    const asked: string[] = [];
    const fetch = (async (url: string | URL | Request) => {
      asked.push(String(url));
      return Response.json({
        resources: [
          { resource: "https://shop.example/weather", accepts: [] },
          { resource: "not a url", accepts: [] },
          { resource: "https://x.example/" },
          null,
        ],
      });
    }) as typeof globalThis.fetch;
    const results = await searchCatalogue("weather in izmir", { fetch });
    expect(results).toHaveLength(1);
    expect(new URL(asked[0] ?? "").searchParams.get("query")).toBe("weather in izmir");
    expect(findListing(URL_, results)?.listing.resource).toBe("https://shop.example/weather");
    expect(findListing("https://shop.example/", results)).toBeNull();
  });

  it("does not take an error or another shape for an empty catalogue", async () => {
    const answers = [new Response("no", { status: 500 }), Response.json({ items: [] })];
    const fetch = (async () => answers.shift()) as unknown as typeof globalThis.fetch;
    await expect(searchCatalogue("x", { fetch })).rejects.toThrow(/500/);
    await expect(searchCatalogue("x", { fetch })).rejects.toThrow(/not a catalogue/);
  });

  it("baret x402 --found refuses a 402 the catalogue lists otherwise", async () => {
    const shop = seller(entry("2000", account(0x33)));
    const resources = [listing("https://shop.example/weather", entry("2000"))];
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).startsWith("https://catalogue.test/")) return Response.json({ resources });
      return shop.fetch(url as string, init);
    });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const env = {
      BARET_AGENT_PRIVATE_KEY: KEY,
      BARET_API_URL: "https://baret.test",
      BARET_X402_CATALOGUE: "https://catalogue.test/search",
      BARET_SPEND_LEDGER: join(mkdtempSync(join(tmpdir(), "baret-")), "spend.json"),
    };
    try {
      expect(await main(["x402", URL_, "--found", "weather"], env)).toBe(1);
      expect(await main(["x402", "https://new.example/", "--found", "weather"], env)).toBe(1);
      expect(log.mock.calls.map((c) => JSON.parse(String(c[0])).problem)).toEqual([
        "payee",
        "not-listed",
      ]);
      expect(shop.sent).toHaveLength(0);
    } finally {
      log.mockRestore();
    }
  });
});
