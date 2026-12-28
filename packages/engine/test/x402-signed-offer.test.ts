import { getChain } from "@baret/chains";
import type { ChainConfig, EngineAdapter } from "@baret/core";
import { describe, expect, it, vi } from "vitest";
import { createEngine, type OfferChecker } from "../src/index.js";

/** TB.24b-2: what the engine makes of a payment's signed offer. The check itself is the API's. */
const chain = getChain("eip155:8453") as ChainConfig;
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

const quiet: EngineAdapter = {
  family: "evm",
  version: "0",
  requestSchema: {
    safeParse: (data: unknown) => ({ success: true, data }),
  } as unknown as EngineAdapter["requestSchema"],
  analyze: async () => ({
    drafts: [],
    confidence: "high",
    estimatedChanges: [],
    allowances: [],
    sources: [],
    pinnedAt: { kind: "block", value: "1" },
    simulation: "none",
  }),
  health: async () => ({ reachable: true, rightChain: true, simulation: "none" }),
};

function judge(
  checkOffer: OfferChecker | undefined,
  { signed = true, policyTemplate = "balanced" as "balanced" | "permissive" } = {},
) {
  return createEngine({
    adapters: { evm: quiet },
    chains: [chain],
    verdictTtlSeconds: 30,
    ...(checkOffer ? { checkOffer } : {}),
  }).analyze({
    chain: chain.id,
    request: {},
    policyTemplate,
    payment: {
      origin: "https://shop.example/pay",
      requirements: {
        scheme: "exact",
        network: chain.id,
        payTo: "0x2222222222222222222222222222222222222222",
        asset: `${chain.id}/erc20:${USDC}`,
        amount: "1000",
      },
      ...(signed ? { signedOffer: { format: "eip712", signature: "0x00", payload: {} } } : {}),
    },
  });
}

describe("a payment's signed offer (TB.24b-2)", () => {
  it("adds nothing but its source when it vouches for the payment", async () => {
    const check = vi.fn<OfferChecker>(async (_p, sameAsset) =>
      sameAsset(USDC.toLowerCase()) && !sameAsset(`0x${"0".repeat(40)}`) ? null : "terms",
    );
    const v = await judge(check);
    expect(v.decision).toBe("safe");
    expect(v.sources).toContainEqual({ name: "x402-signed-offer", status: "ok" });
  });

  it("blocks one that does not, as a changed 402 would be", async () => {
    const v = await judge(async () => "key");
    expect(v.decision).toBe("blocked");
    expect(v.findings).toMatchObject([
      {
        code: "X402_OFFER_INVALID",
        values: { origin: "https://shop.example" },
        details: { problem: "key" },
      },
    ]);
    expect(v.sources).toEqual([]);
    expect((await judge(async () => "key", { policyTemplate: "permissive" })).decision).toBe(
      "caution",
    );
  });

  it("never takes an offer nobody checked for a good one", async () => {
    expect((await judge(undefined)).findings[0]?.details).toEqual({ problem: "unchecked" });
  });

  it("asks nothing when the payment carries no offer", async () => {
    const check = vi.fn<OfferChecker>();
    expect((await judge(check, { signed: false })).findings).toEqual([]);
    expect(check).not.toHaveBeenCalled();
  });
});
