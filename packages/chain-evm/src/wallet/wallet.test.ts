import { decodeFunctionData, keccak256, stringToHex } from "viem";
import { describe, expect, it } from "vitest";
import { chainIdOf, PAYMENT_GUARD_ABI, paymentGuardPay, x402Offer } from "./index.js";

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
