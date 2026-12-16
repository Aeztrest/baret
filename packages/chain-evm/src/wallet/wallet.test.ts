import { decodeFunctionData, keccak256, stringToHex } from "viem";
import { describe, expect, it } from "vitest";
import {
  chainIdOf,
  type EvmChainClient,
  type EvmReceipt,
  evmSettlement,
  PAYMENT_GUARD_ABI,
  paymentGuardPay,
  x402Offer,
} from "./index.js";

const PAY_TO = "0x2222222222222222222222222222222222222222";
const USDC = "0x534b2f3A21130d7a60830c2Df862319e593943A3";

describe("EVM wallet", () => {
  it("reads the chain id from CAIP-2 and refuses another family", () => {
    expect(chainIdOf("eip155:10143")).toBe(10143);
    expect(() => chainIdOf("stellar:pubnet")).toThrow();
  });

  it("picks the exact entry for this chain, by CAIP-2 or v1 name, v1 or v2 amount", () => {
    const entry = { scheme: "exact", payTo: PAY_TO, asset: USDC };
    const accepts = [
      { ...entry, network: "eip155:8453", maxAmountRequired: "1" },
      { ...entry, scheme: "upto", network: "eip155:10143", maxAmountRequired: "2" },
      { ...entry, network: "monad-testnet", amount: "3" },
    ];
    expect(x402Offer("eip155:10143", accepts)?.requirements).toEqual({
      scheme: "exact",
      network: "eip155:10143",
      payTo: PAY_TO,
      asset: `eip155:10143/erc20:${USDC}`,
      amount: "3",
    });
    expect(x402Offer("eip155:1", accepts)).toBeNull();
    expect(x402Offer("eip155:8453", [{ ...entry, network: "base", amount: "1.5" }])).toBeNull();
  });

  it("encodes PaymentGuard.pay with the reference's hash", () => {
    const call = paymentGuardPay({ vault: USDC, merchant: PAY_TO, amount: 7n, reference: "inv-1" });
    const { functionName, args } = decodeFunctionData({
      abi: PAYMENT_GUARD_ABI,
      data: call.data ?? "0x",
    });
    expect(functionName).toBe("pay");
    expect(args).toEqual([PAY_TO, 7n, keccak256(stringToHex("inv-1"))]);
  });
});

describe("x402 settlement on chain (TB.24d)", () => {
  const TOKEN = "0x534b2f3A21130d7a60830c2Df862319e593943A3";
  const PAYER = "0x1111111111111111111111111111111111111111";
  const PAY_TO = "0x2222222222222222222222222222222222222222";
  const TX = `0x${"ab".repeat(32)}`;
  const req = {
    scheme: "exact" as const,
    network: "eip155:10143",
    payTo: PAY_TO,
    asset: `eip155:10143/erc20:${TOKEN}`,
    amount: "250000",
  };
  const topic = (a: string) => `0x${a.slice(2).toLowerCase().padStart(64, "0")}` as const;
  const transfer = (from: string, to: string, value: bigint, token = TOKEN) => ({
    address: token as `0x${string}`,
    topics: [keccak256(stringToHex("Transfer(address,address,uint256)")), topic(from), topic(to)],
    data: `0x${value.toString(16).padStart(64, "0")}` as `0x${string}`,
  });
  const client = (r: EvmReceipt | null | Error): EvmChainClient => ({
    prepare: async () => {
      throw new Error("unused");
    },
    send: async () => "0x",
    receipt: async () => {
      if (r instanceof Error) throw r;
      return r;
    },
  });
  const check = (r: EvmReceipt | null | Error, tx = TX) =>
    evmSettlement(client(r), PAYER, req as never, tx);

  it("confirms a transaction that moved exactly the amount to payTo", async () => {
    expect(await check({ status: "success", logs: [transfer(PAYER, PAY_TO, 250_000n)] })).toEqual({
      status: "confirmed",
      amount: "250000",
    });
  });

  it.each([
    ["moved more", [transfer(PAYER, PAY_TO, 300_000n)]],
    [
      "paid someone else",
      [transfer(PAYER, "0x3333333333333333333333333333333333333333", 250_000n)],
    ],
    [
      "moved another token",
      [transfer(PAYER, PAY_TO, 250_000n, "0x4444444444444444444444444444444444444444")],
    ],
    ["moved nothing", []],
  ])("reports a transaction that %s", async (_n, logs) => {
    expect((await check({ status: "success", logs })).status).toBe("mismatch");
  });

  it("reports a reverted transaction, a missing one as pending, a non-hash and an RPC error", async () => {
    expect((await check({ status: "reverted", logs: [] })).status).toBe("mismatch");
    expect(await check(null)).toEqual({ status: "pending" });
    expect((await check(null, "settled")).status).toBe("mismatch");
    expect((await check(new Error("429"))).status).toBe("unavailable");
  });
});
