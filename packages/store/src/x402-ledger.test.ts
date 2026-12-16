import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Store } from "./store.js";
import { pgliteSql } from "./testing/pglite.js";

let store: Store;
beforeEach(async () => {
  store = new Store(await pgliteSql());
  await store.migrate();
});
afterEach(() => store.close());

const at = (iso: string) => new Date(iso);
const USDC = "eip155:8453/erc20:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const entry = (keyId: string, over: Partial<Parameters<Store["recordPayment"]>[0]> = {}) => ({
  keyId,
  chain: "eip155:8453",
  asset: USDC,
  payTo: "0x21a31Ee1afC51d94C2eFcCAa2092aD1028285549",
  amount: "10000",
  origin: "https://shop.example",
  paymentHash: "h1",
  requestId: "r1",
  decision: "safe" as const,
  at: at("2026-12-09T10:00:00Z"),
  ...over,
});

describe("x402 ledger (ADR-0023)", () => {
  it("returns the last 24 hours of a key's payments and whether it paid the payee", async () => {
    const { row: a } = await store.createApiKey("a");
    const { row: b } = await store.createApiKey("b");
    await store.recordPayment(entry(a.id));
    await store.recordPayment(
      entry(a.id, { paymentHash: "h0", amount: "5", at: at("2026-12-08T09:00:00Z") }),
    );
    await store.recordPayment(
      entry(b.id, { paymentHash: "h2", payTo: "0x00000000000000000000000000000000000000b2" }),
    );
    const payee = {
      chain: "eip155:8453",
      payTo: "0x21A31EE1AFC51D94C2EFCCAA2092AD1028285549",
      origin: "https://shop.example",
    };
    const v = await store.ledgerView(a.id, payee, at("2026-12-09T11:00:00Z"));
    expect(v.spent).toEqual([{ asset: USDC, amount: "10000", timestamp: 1796810400 }]);
    expect(v.paidBefore).toBe(true);
    expect(v.originPayees).toEqual(["0x21a31ee1afc51d94c2efccaa2092ad1028285549"]);
    expect(
      (
        await store.ledgerView(
          a.id,
          { ...payee, origin: "https://other.example" },
          at("2026-12-09T11:00:00Z"),
        )
      ).originPayees,
    ).toEqual([]);
    expect((await store.ledgerView(b.id, payee, at("2026-12-09T11:00:00Z"))).paidBefore).toBe(
      false,
    );
    expect(
      (await store.ledgerView(a.id, { ...payee, chain: "eip155:1" }, at("2026-12-09T11:00:00Z")))
        .paidBefore,
    ).toBe(false);
  });

  it("records a retried request once and keeps amounts beyond 64 bits", async () => {
    const { row } = await store.createApiKey("a");
    const big = (2n ** 200n).toString();
    await store.recordPayment(entry(row.id, { amount: big }));
    await store.recordPayment(entry(row.id, { amount: big, requestId: "r2" }));
    const v = await store.ledgerView(
      row.id,
      { chain: "eip155:8453", payTo: "0x0", origin: "https://shop.example" },
      at("2026-12-09T10:30:00Z"),
    );
    expect(v.spent.map((s) => s.amount)).toEqual([big]);
  });
});
