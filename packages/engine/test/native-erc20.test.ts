import { createEvmAdapter } from "@baret/chain-evm/engine";
import { getChain, policyContext } from "@baret/chains";
import { type ChainConfig, createPolicy } from "@baret/core";
import { type Address, encodeFunctionData, erc20Abi, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { createEngine } from "../src/index.js";
import { FakeRpc, NOW, PEER, transferLog, USER } from "./parity/metropolis-fake.js";

/**
 * TB.12b: on Arc the native balance (18 decimals) and the USDC ERC-20 (6) are one balance.
 * The logs are the ones Arc mainnet gives (eth_simulateV1, 2026-12-29): a native send logs
 * once, from the system address; an ERC-20 transfer logs there and at the token.
 */
const chain = getChain("eip155:5042") as ChainConfig;
const USDC = "0x3600000000000000000000000000000000000000" as Address;
const SYSTEM = "0xffffFFFfFFffffffffffffffFfFFFfffFFFfFFfE" as Address;
const RAW = 10n ** 12n;
const GAS_PRICE = 20n * 10n ** 9n; // Arc's floor

function analyze(
  tx: { to: Address; value?: string; data?: Hex },
  frame: Record<string, unknown> | null,
  held = 100_000_000n,
  maxLossPercent = 50,
) {
  const rpc = new FakeRpc();
  rpc.meta.set(USDC, { symbol: "USDC", decimals: 6 });
  rpc.code.set(USDC, "0x60");
  rpc.erc20.set(`${USDC}:${USER}`, held);
  rpc.native.set(USER, held * RAW + 5n);
  rpc.gasPrice = GAS_PRICE;
  rpc.frame = frame && ({ type: "CALL", from: USER, input: "0x", ...frame } as never);
  const policy = createPolicy("balanced", policyContext(chain));
  policy.core.maxLossPercent = maxLossPercent;
  return createEngine({
    adapters: {
      evm: createEvmAdapter(() => ({
        network: {
          chain,
          chainId: 5042,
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
  }).analyze({
    chain: chain.id,
    request: { kind: "call", tx: { from: USER, ...tx } },
    policy,
  });
}

/** 50,000 gas at 20 gwei: 0.001 USDC. */
const FEE = 1_000n;
const amount = 40_000_000n;
const erc20 = {
  to: USDC,
  data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [PEER, amount] }),
};
const usdcRow = (delta: bigint) => ({
  asset: { id: chain.nativeAsset.id, symbol: "USDC", decimals: 6 },
  before: "100000000",
  after: (100_000_000n + delta).toString(),
  delta: delta.toString(),
});

describe("one balance behind two interfaces (TB.12b)", () => {
  it("counts an ERC-20 transfer once, fee included", async () => {
    const v = await analyze(erc20, {
      to: USDC,
      input: erc20.data,
      logs: [transferLog(SYSTEM, USER, PEER, amount * RAW), transferLog(USDC, USER, PEER, amount)],
    });
    expect(v.estimatedChanges).toHaveLength(1);
    expect(v.estimatedChanges[0]).toMatchObject(usdcRow(-amount - FEE));
    // 40% leaves. Counted twice it would be 80%, over the limit of 50.
    expect(v.findings.map((f) => f.code)).not.toContain("ESTIMATED_LOSS_EXCEEDS_MAX");
  });

  it("counts a native send once, with or without the system's log", async () => {
    const value = `0x${(amount * RAW).toString(16)}`;
    const sent = { to: PEER, value: (amount * RAW).toString() };
    for (const logs of [[transferLog(SYSTEM, USER, PEER, amount * RAW)], []]) {
      const v = await analyze(sent, { to: PEER, value, logs });
      expect(v.estimatedChanges).toHaveLength(1);
      expect(v.estimatedChanges[0]).toMatchObject(usdcRow(-amount - FEE));
    }
    // No trace at all: read from the transaction itself.
    const blind = await analyze(sent, null);
    expect(blind.estimatedChanges[0]).toMatchObject(usdcRow(-amount - FEE));
  });

  it("adds a native send and an ERC-20 transfer to the same account", async () => {
    const v = await analyze(
      { to: PEER },
      {
        to: PEER,
        value: `0x${(amount * RAW).toString(16)}`,
        logs: [
          transferLog(SYSTEM, USER, PEER, amount * RAW),
          transferLog(SYSTEM, USER, PEER, 20_000_000n * RAW),
          transferLog(USDC, USER, PEER, 20_000_000n),
        ],
      },
    );
    expect(v.estimatedChanges[0]).toMatchObject(usdcRow(-60_000_000n - FEE));
    expect(v.findings.map((f) => f.code)).toContain("ESTIMATED_LOSS_EXCEEDS_MAX");
  });

  it("rounds what leaves up", async () => {
    const v = await analyze({ to: PEER, value: "1" }, { to: PEER, value: "0x1", logs: [] });
    expect(v.estimatedChanges[0]).toMatchObject(usdcRow(-1n - FEE));
  });

  it("does not let the system's log pass for a token of its own", async () => {
    const v = await analyze(
      { to: PEER },
      {
        to: PEER,
        logs: [transferLog(SYSTEM, USER, PEER, amount * RAW)],
      },
    );
    expect(JSON.stringify(v.estimatedChanges).toLowerCase()).not.toContain("fffffffe");
    expect(v.estimatedChanges[0]).toMatchObject(usdcRow(-amount - FEE));
  });
});
