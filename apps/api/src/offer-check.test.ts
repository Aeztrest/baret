import type { LookupFunction } from "node:net";
import { localSigner, offerReceiptTypedData } from "@baret/chain-evm/wallet";
import type { PaymentContext } from "@baret/core";
import { describe, expect, it, vi } from "vitest";
import { dohTxt, isPublicAddress, offerChecker, publicGet, publicLookup } from "./offer-check.js";

const NOW = 1_800_000_000;
const NET = "eip155:8453";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
// Throwaway keys for signatures in tests; they hold nothing anywhere.
const seller = localSigner(`0x${"2".repeat(64)}`);
const stranger = localSigner(`0x${"3".repeat(64)}`);
const PAYEE = "0x2222222222222222222222222222222222222222";

const terms = {
  version: 1,
  resourceUrl: "https://shop.example/answer",
  scheme: "exact",
  network: NET,
  asset: USDC,
  payTo: seller.address as string,
  amount: "1000",
  validUntil: NOW + 60,
};

async function offerBy(signer: typeof seller, over: Partial<typeof terms> = {}) {
  const payload = { ...terms, ...over };
  const signature = await signer.signTypedData(offerReceiptTypedData("offer", payload));
  return { format: "eip712", signature, payload };
}

function check(signedOffer: PaymentContext["signedOffer"], payTo = terms.payTo, didDoc?: unknown) {
  const fetch = vi.fn(async () => {
    if (didDoc === undefined) throw new Error("no such host");
    return Response.json(didDoc);
  });
  const checker = offerChecker({
    fetch: fetch as unknown as typeof globalThis.fetch,
    resolveTxt: async () => [],
  });
  return checker(
    {
      origin: "https://shop.example",
      requirements: {
        scheme: "exact",
        network: NET,
        payTo,
        asset: `${NET}/erc20:${USDC}`,
        amount: "1000",
      },
      ...(signedOffer ? { signedOffer } : {}),
    },
    (asset) => asset.toLowerCase() === USDC.toLowerCase(),
    NOW,
  );
}

describe("the seller's signed offer, checked by Baret (TB.24b-2)", () => {
  it("vouches for the payment when the payee, or a key the site publishes, signed it", async () => {
    expect(await check(await offerBy(seller))).toBeNull();
    const byKey = await offerBy(stranger, { payTo: PAYEE });
    const did = { verificationMethod: [{ blockchainAccountId: `eip155:1:${stranger.address}` }] };
    expect(await check(byKey, PAYEE, did)).toBeNull();
    expect(await check(byKey, PAYEE)).toBe("key");
  });

  it("says what is wrong with one that does not", async () => {
    expect(await check(await offerBy(seller, { amount: "1" }))).toBe("terms");
    expect(await check(await offerBy(seller, { network: "eip155:1" }))).toBe("terms");
    expect(await check(await offerBy(seller), PAYEE)).toBe("terms");
    expect(await check(await offerBy(seller, { validUntil: NOW - 1 }))).toBe("expired");
    expect(await check(await offerBy(seller, { resourceUrl: "https://a.example/" }))).toBe(
      "resource",
    );
    expect(await check({ ...(await offerBy(seller)), signature: "0x00" })).toBe("signature");
    expect(await check({ format: "pgp", signature: "x" })).toBe("format");
    // The terms were changed after signing: another key recovers, and it is nobody's.
    const good = await offerBy(seller, { amount: "1" });
    expect(await check({ ...good, payload: { ...terms } })).toBe("key");
  });
});

describe("requests to a host the caller names", () => {
  it("knows a public address from any other", () => {
    for (const a of ["1.1.1.1", "172.32.0.1", "2606:4700::1111"]) {
      expect(isPublicAddress(a), a).toBe(true);
    }
    for (const a of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "255.255.255.255",
      "::1",
      "::",
      "::ffff:127.0.0.1",
      "::ffff:1.1.1.1",
      "64:ff9b::7f00:1",
      "fd00::1",
      "fe80::1",
      "2002:7f00:1::",
      "2001:db8::1",
      "nonsense",
    ]) {
      expect(isPublicAddress(a), a).toBe(false);
    }
  });

  it("does not connect to a name with an address that is not public", async () => {
    const answers = (...addresses: string[]) =>
      publicLookup(((_h: string, _o: unknown, cb: (e: null, a: unknown) => void) =>
        cb(
          null,
          addresses.map((address) => ({ address, family: 4 })),
        )) as never);
    const run = (lookup: LookupFunction, all = false) =>
      new Promise((resolve) =>
        lookup("x.example", { all }, (err, address) => resolve(err ? err.message : address)),
      );
    expect(await run(answers("1.1.1.1"))).toBe("1.1.1.1");
    expect(await run(answers("1.1.1.1"), true)).toEqual([{ address: "1.1.1.1", family: 4 }]);
    expect(await run(answers("127.0.0.1"))).toMatch(/not a public host/);
    expect(await run(answers("1.1.1.1", "10.0.0.1"))).toMatch(/not a public host/);
    expect(await run(answers())).toMatch(/not a public host/);
    await expect(
      publicGet("https://x.example/.well-known/did.json", answers("169.254.169.254")),
    ).rejects.toThrow(/not a public host/);
  });

  it("asks only https sites with a name, on the default port", async () => {
    const lookup = vi.fn() as unknown as LookupFunction;
    for (const url of [
      "http://shop.example/",
      "https://shop.example:8443/",
      "https://1.1.1.1/",
      "https://[::1]/",
      "https://2130706433/",
      "https://user@shop.example/",
    ]) {
      await expect(publicGet(url, lookup), url).rejects.toThrow(/not a public https site/);
    }
    expect(lookup).not.toHaveBeenCalled();
  });

  it("reads TXT records, and none from a failed validation", async () => {
    const answer = (body: unknown) => (async () => Response.json(body)) as unknown as typeof fetch;
    const records = [
      { type: 16, data: '"v=1;" "controller=did:jwk:abc"' },
      { type: 5, data: "alias.example." },
    ];
    expect(await dohTxt("_controllers.x", answer({ Status: 0, Answer: records }))).toEqual([
      ["v=1;", "controller=did:jwk:abc"],
    ]);
    expect(await dohTxt("_controllers.x", answer({ Status: 2, Answer: records }))).toEqual([]);
    expect(await dohTxt("_controllers.x", answer({ Status: 3 }))).toEqual([]);
  });
});
