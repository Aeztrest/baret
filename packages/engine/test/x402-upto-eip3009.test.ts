import { createEvmAdapter } from "@baret/chain-evm/engine";
import { x402Authorization, x402Offer } from "@baret/chain-evm/wallet";
import { getChain } from "@baret/chains";
import type { ChainConfig } from "@baret/core";
import type { Address } from "viem";
import { describe, expect, it } from "vitest";
import { createEngine } from "../src/index.js";
import { DRAINER, FakeRpc, NOW, SHOP, USER } from "./parity/metropolis-fake.js";

/** TB.24e-2: x402 `upto` through EIP-3009. The message names only the proxy; the payee is in its nonce. */
const chain = getChain("eip155:8453") as ChainConfig;
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" as Address;
const FACILITATOR = "0xFAC1000000000000000000000000000000000001" as Address;

function engine() {
  const rpc = new FakeRpc();
  rpc.meta.set(USDC, { symbol: "USDC", decimals: 6 });
  rpc.erc20.set(`${USDC}:${USER}`, 1_000_000_000n);
  return createEngine({
    adapters: {
      evm: createEvmAdapter(() => ({
        network: {
          chain,
          chainId: 8453,
          usdcAddress: USDC,
          knownContracts: [],
          paymentGuardFactoryAddress: null,
          cleanverse: null,
        },
        rpc,
        sources: {
          reputation: null,
          registry: { name: "reported-list", lookup: async () => new Map() },
          compliance: null,
        },
        maxTxGas: null,
      })),
    },
    chains: [chain],
    verdictTtlSeconds: 30,
    now: () => NOW,
  });
}

/** Signs for `signedFor` and `settler`, then asks Baret about a 402 that names SHOP. */
async function codes(
  o: { signedFor?: string; settler?: string; salt?: string | null; named?: string | null } = {},
) {
  const offer = x402Offer(
    "eip155:8453",
    [
      {
        scheme: "upto",
        network: "eip155:8453",
        amount: "1000000",
        asset: USDC,
        payTo: o.signedFor ?? SHOP,
        maxTimeoutSeconds: 300,
        extra: {
          assetTransferMethod: "eip3009",
          name: "USD Coin",
          version: "2",
          facilitatorAddress: o.settler ?? FACILITATOR,
        },
      },
    ],
    { upto: true },
  );
  if (!offer) throw new Error("no offer");
  const auth = x402Authorization("eip155:8453", USER, offer, NOW);
  const salt = o.salt === undefined ? auth.salt : o.salt;
  const { facilitatorAddress: _f, ...terms } = offer.requirements;
  const named = o.named === undefined ? FACILITATOR : o.named;
  const v = await engine().analyze({
    chain: "eip155:8453",
    request: auth.request,
    payment: {
      origin: "https://shop.example",
      requirements: { ...terms, payTo: SHOP, ...(named ? { facilitatorAddress: named } : {}) },
      ...(salt ? { salt } : {}),
      spendHistory: [],
    },
  });
  return { decision: v.decision, codes: v.findings.map((f) => f.code) };
}

describe("x402 upto through EIP-3009 (TB.24e-2)", () => {
  it("reads the payee out of the nonce", async () => {
    expect(await codes()).toEqual({ decision: "safe", codes: [] });
  });

  it("blocks what the nonce does not prove: another payee, settler or salt, or none", async () => {
    for (const o of [
      { signedFor: DRAINER },
      { settler: DRAINER },
      { salt: `0x${"00".repeat(32)}` },
      { salt: null },
      { named: null },
    ]) {
      const r = await codes(o);
      expect(r.codes, JSON.stringify(o)).toContain("X402_DESTINATION_MISMATCH");
      expect(r.decision).toBe("blocked");
    }
  });
});
