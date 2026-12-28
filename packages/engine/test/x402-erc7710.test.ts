import { createEvmAdapter } from "@baret/chain-evm/engine";
import { type DelegationFramework, delegationFramework, getChain } from "@baret/chains";
import type { ChainConfig, Verdict } from "@baret/core";
import {
  type Address,
  encodeFunctionData,
  encodePacked,
  erc20Abi,
  getAddress,
  type Hex,
} from "viem";
import { describe, expect, it } from "vitest";
import { createEngine } from "../src/index.js";
import { DRAINER, FakeRpc, NOW, SHOP, transferLog, USER } from "./parity/metropolis-fake.js";

/** TB.3g: an x402 payment signed as an ERC-7710 delegation (MetaMask's framework). */
const chain = getChain("eip155:10143") as ChainConfig;
const framework = delegationFramework(chain.id) as DelegationFramework;
const e = framework.enforcers;
const USDC = "0x534b2f3A21130d7a60830c2Df862319e593943A3" as Address;
const FACILITATOR = getAddress("0xfac1000000000000000000000000000000000001");
const ANY = getAddress("0x0000000000000000000000000000000000000a11");
const ROOT = `0x${"ff".repeat(32)}`;

const word = (v: bigint | number): Hex => encodePacked(["uint256"], [BigInt(v)]);
const limit = (amount = 1_000_000n, token = USDC) => ({
  enforcer: e.erc20TransferAmount,
  terms: encodePacked(["address", "uint256"], [token, amount]),
});
/** Fixes the recipient word of `transfer(address,uint256)`. */
const payee = (to: Address) => ({
  enforcer: e.allowedCalldata,
  terms: encodePacked(["uint256", "uint256"], [4n, BigInt(to)]),
});
const redeemer = (a: Address) => ({ enforcer: e.redeemer, terms: a as Hex });
const window = (after: number, before: number) => ({
  enforcer: e.timestamp,
  terms: encodePacked(["uint128", "uint128"], [BigInt(after), BigInt(before)]),
});
const transfer = (to: Address, amount = 1_000_000n) =>
  encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] });
const exactly = (data: Hex) => ({
  enforcer: e.exactExecution,
  terms: encodePacked(["address", "uint256", "bytes"], [USDC, 0n, data]),
});
const times = (n: number) => ({ enforcer: e.limitedCalls, terms: word(n) });

function rpcFor(): FakeRpc {
  const rpc = new FakeRpc();
  rpc.meta.set(USDC, { symbol: "USDC", decimals: 6 });
  rpc.code.set(USDC, "0x60");
  rpc.erc20.set(`${USDC}:${USER}`, 1_000_000_000n);
  // The account answers the manager: it is a delegator.
  rpc.outcome = { ok: true, returnData: "0x01" };
  return rpc;
}

const analyze = (
  caveats: { enforcer: string; terms: Hex }[],
  over: Record<string, unknown> = {},
  rpc = rpcFor(),
  manager = framework.manager,
) =>
  createEngine({
    adapters: {
      evm: createEvmAdapter(() => ({
        network: {
          chain,
          chainId: 10143,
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
    request: {
      kind: "typed-data",
      typedData: {
        signer: USER,
        domain: {
          name: "DelegationManager",
          version: "1",
          chainId: 10143,
          verifyingContract: manager,
        },
        types: {
          Delegation: [
            { name: "delegate", type: "address" },
            { name: "delegator", type: "address" },
            { name: "authority", type: "bytes32" },
            { name: "caveats", type: "Caveat[]" },
            { name: "salt", type: "uint256" },
          ],
          Caveat: [
            { name: "enforcer", type: "address" },
            { name: "terms", type: "bytes" },
          ],
        },
        primaryType: "Delegation",
        message: { delegate: ANY, delegator: USER, authority: ROOT, caveats, salt: "1", ...over },
      },
    },
    payment: {
      origin: "https://shop.example",
      requirements: {
        scheme: "exact",
        network: chain.id,
        payTo: SHOP,
        asset: `${chain.id}/erc20:${USDC}`,
        amount: "1000000",
      },
      spendHistory: [],
    },
  });
const codes = (v: Verdict) => v.findings.map((f) => f.code);
const unread = (v: Verdict) => {
  expect(codes(v)).toContain("SIGNATURE_NOT_UNDERSTOOD");
  expect(v.decision).toBe("blocked");
};

describe("x402 payments through an ERC-7710 delegation (TB.3g)", () => {
  it("lists its contracts the way the engine compares them", () => {
    for (const a of [framework.manager, ...Object.values(e)]) expect(getAddress(a)).toBe(a);
  });

  it("reads a capped transfer to the 402's payee as that payment", async () => {
    const v = await analyze([limit(), payee(SHOP), redeemer(FACILITATOR), window(0, NOW + 600)]);
    expect(codes(v)).toEqual([]);
    expect(v.decision).toBe("safe");
    expect(v.estimatedChanges[0]?.delta).toBe("-1000000");
    // A caveat Baret does not know only narrows it further.
    const more = await analyze([limit(), payee(SHOP), { enforcer: DRAINER, terms: "0x01" }]);
    expect(more.decision).toBe("safe");
  });

  it("blocks one that lets the facilitator pick who is paid", async () => {
    const v = await analyze([limit(), redeemer(FACILITATOR), window(0, NOW + 600)]);
    expect(codes(v)).toContain("PERMIT_SIGNATURE_DETECTED");
    expect(codes(v)).toContain("X402_DESTINATION_MISMATCH");
    expect(v.decision).toBe("blocked");
  });

  it("holds the total and the payee to the 402", async () => {
    expect(codes(await analyze([limit(5_000_000n), payee(SHOP)]))).toContain(
      "X402_AMOUNT_MISMATCH",
    );
    expect(codes(await analyze([limit(), payee(DRAINER)]))).toContain("X402_DESTINATION_MISMATCH");
    // The lowest of two limits counts.
    expect((await analyze([limit(5_000_000n), limit(), payee(SHOP)])).decision).toBe("safe");
  });

  it("simulates one exact call, and reads nothing from one allowed twice", async () => {
    const rpc = rpcFor();
    rpc.frame = {
      type: "CALL",
      from: USER,
      to: USDC,
      value: "0x0",
      input: transfer(SHOP),
      logs: [transferLog(USDC, USER, SHOP, 1_000_000n)],
    } as never;
    const once = await analyze([exactly(transfer(SHOP)), times(1)], {}, rpc);
    expect(codes(once)).toEqual([]);
    expect(once.decision).toBe("safe");
    unread(await analyze([exactly(transfer(SHOP)), times(2)], {}, rpc));
    unread(await analyze([exactly(transfer(SHOP))], {}, rpc));
  });

  it("does not read what it cannot bound", async () => {
    unread(await analyze([]));
    unread(await analyze([redeemer(FACILITATOR), window(0, NOW + 600)]));
    // Somebody else's delegation passed on, somebody else's account, another manager.
    unread(await analyze([limit(), payee(SHOP)], { authority: word(7) }));
    unread(await analyze([limit(), payee(SHOP)], { delegator: DRAINER }));
    unread(await analyze([limit(), payee(SHOP)], {}, rpcFor(), DRAINER));
    // Terms the caveats' own contracts refuse, or that contradict each other.
    unread(await analyze([{ ...limit(), terms: "0x01" }, payee(SHOP)]));
    unread(await analyze([limit(), limit(1n, SHOP), payee(SHOP)]));
    unread(await analyze([limit(), payee(SHOP), payee(DRAINER)]));
  });

  it("says when it could not be redeemed", async () => {
    const reason = async (v: Promise<Verdict>) =>
      (await v).findings.find((f) => f.code === "AUTHORIZATION_WOULD_FAIL")?.details?.reason;
    const pay = [limit(), payee(SHOP)];
    expect(await reason(analyze([...pay, window(0, NOW)]))).toBe("expired");
    expect(await reason(analyze([...pay, window(NOW + 5, 0)]))).toBe("not-yet-valid");
    const wallet = rpcFor();
    wallet.outcome = { ok: true, returnData: "0x" };
    expect(await reason(analyze(pay, {}, wallet))).toBe("not-a-delegator");
    const refused = rpcFor();
    refused.outcome = { ok: false, revertReason: "NotDelegationManager", revertData: null };
    expect(await reason(analyze(pay, {}, refused))).toBe("reverts");
  });
});
