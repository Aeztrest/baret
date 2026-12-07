import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import type { CallParams, EvmRpc } from "../rpc.js";
import type { NormalizedTx } from "./decode.js";
import { pricedCall } from "./priced.js";

const FROM = getAddress("0x00000000000000000000000000000000000000a1");
const TO = getAddress("0x00000000000000000000000000000000000000b2");
const BLOCK = 100n;

const tx = (over: Partial<NormalizedTx> = {}): NormalizedTx => ({
  from: FROM,
  to: TO,
  value: 10n ** 16n,
  data: "0x",
  gas: null,
  gasPrice: null,
  ...over,
});

/**
 * A node with a balance: an estimate at a price fails when no limit is affordable, the way
 * a node caps the search at what the balance pays for.
 */
function node(opts: { gasPrice?: bigint; needed?: bigint; balance?: bigint } = {}) {
  const needed = opts.needed ?? 21_000n;
  const balance = opts.balance ?? 10n ** 18n;
  const estimates: CallParams[] = [];
  let priceReads = 0;
  const rpc = {
    async getGasPrice() {
      priceReads += 1;
      return opts.gasPrice ?? 50n * 10n ** 9n;
    },
    async estimateGas(p: CallParams) {
      estimates.push(p);
      if (p.gasPrice == null) return needed;
      return needed * p.gasPrice + p.value <= balance ? needed : null;
    },
  } as unknown as EvmRpc;
  return { rpc, estimates, priceReads: () => priceReads };
}

describe("pricedCall", () => {
  it("runs at the sender's price with the estimated limit when the sender pays", async () => {
    const n = node();
    const r = await pricedCall(n.rpc, tx(), BLOCK, true);
    expect(r.priced).toBe(true);
    expect(r.params.gasPrice).toBe(50n * 10n ** 9n);
    expect(r.params.gas).toBe(21_000n);
    expect(r.estimate).toBe(21_000n);
  });

  it("keeps the price and the limit the transaction itself sets", async () => {
    const n = node();
    const r = await pricedCall(n.rpc, tx({ gas: 90_000n, gasPrice: 7n * 10n ** 9n }), BLOCK, true);
    expect(r.params.gasPrice).toBe(7n * 10n ** 9n);
    expect(r.params.gas).toBe(90_000n);
    expect(n.priceReads()).toBe(0);
  });

  it("runs without a price when the balance cannot pay the fee", async () => {
    const n = node({ balance: 10n ** 16n });
    const r = await pricedCall(n.rpc, tx(), BLOCK, true);
    expect(r.priced).toBe(false);
    expect(r.params.gasPrice).toBeUndefined();
    expect(r.params.gas).toBeNull();
    expect(r.estimate).toBe(21_000n);
    // The fee is still known, so the fee and loss rules see it.
    expect(r.gasPrice).toBe(50n * 10n ** 9n);
  });

  it("runs without a price when a relayer pays", async () => {
    const n = node();
    const r = await pricedCall(n.rpc, tx(), BLOCK, false);
    expect(r.priced).toBe(false);
    expect(r.gasPrice).toBe(0n);
    expect(r.params.gasPrice).toBeUndefined();
    expect(n.priceReads()).toBe(0);
  });

  it("asks for an estimate at the price before one without it", async () => {
    const n = node({ balance: 0n });
    await pricedCall(n.rpc, tx({ value: 0n }), BLOCK, true);
    expect(n.estimates.map((e) => e.gasPrice ?? null)).toEqual([50n * 10n ** 9n, null]);
  });
});
