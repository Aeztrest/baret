import { createEvmAdapter, MAX_TX_GAS } from "@baret/chain-evm/engine";
import { getChain } from "@baret/chains";
import type { ChainConfig, Verdict } from "@baret/core";
import { type Address, getAddress } from "viem";
import { describe, expect, it } from "vitest";
import { createEngine } from "../src/index.js";
import { DRAINER, FakeRpc, NOW, SHOP, USER } from "./parity/metropolis-fake.js";

/** TB.3b: x402 payments signed through Permit2 and the x402 proxies (exact and upto). */
const chain = getChain("eip155:10143") as ChainConfig;
const USDC = "0x534b2f3A21130d7a60830c2Df862319e593943A3" as Address;
const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3" as Address;
const EXACT = "0x402085c248EeA27D92E8b30b2C58ed07f9E20001" as Address;
const UPTO = "0x4020A4f3b7b90ccA423B9fabCc0CE57C6C240002" as Address;
const FACILITATOR = "0xfAc1000000000000000000000000000000000001" as Address;

function engine() {
  const rpc = new FakeRpc();
  rpc.meta.set(USDC, { symbol: "USDC", decimals: 6 });
  rpc.erc20.set(`${USDC}:${USER}`, 1_000_000_000n);
  return createEngine({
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
        maxTxGas: MAX_TX_GAS[chain.id] ?? null,
      })),
    },
    chains: [chain],
    verdictTtlSeconds: 30,
    now: () => NOW,
  });
}

interface Sig {
  scheme?: "exact" | "upto";
  spender?: Address;
  to?: Address;
  amount?: string;
  deadline?: number;
  witnessTypes?: { name: string; type: string }[];
}

function permit2Payment(s: Sig = {}) {
  const scheme = s.scheme ?? "exact";
  const witness =
    s.witnessTypes ??
    (scheme === "upto"
      ? [
          { name: "to", type: "address" },
          { name: "facilitator", type: "address" },
          { name: "validAfter", type: "uint256" },
        ]
      : [
          { name: "to", type: "address" },
          { name: "validAfter", type: "uint256" },
        ]);
  return {
    signer: USER,
    domain: { name: "Permit2", chainId: 10143, verifyingContract: PERMIT2 },
    types: {
      PermitWitnessTransferFrom: [
        { name: "permitted", type: "TokenPermissions" },
        { name: "spender", type: "address" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
        { name: "witness", type: "Witness" },
      ],
      TokenPermissions: [
        { name: "token", type: "address" },
        { name: "amount", type: "uint256" },
      ],
      Witness: witness,
    },
    primaryType: "PermitWitnessTransferFrom",
    message: {
      permitted: { token: USDC, amount: s.amount ?? "1000000" },
      spender: s.spender ?? (scheme === "upto" ? UPTO : EXACT),
      nonce: "77",
      deadline: String(s.deadline ?? NOW + 600),
      witness: {
        to: s.to ?? SHOP,
        validAfter: "0",
        ...(scheme === "upto" ? { facilitator: FACILITATOR } : {}),
      },
    },
  };
}

const analyze = (s: Sig = {}, amount = "1000000", named?: string) =>
  engine().analyze({
    chain: "eip155:10143",
    request: { kind: "typed-data", typedData: permit2Payment(s) },
    payment: {
      origin: "https://shop.example",
      requirements: {
        scheme: s.scheme ?? "exact",
        network: "eip155:10143",
        payTo: SHOP,
        asset: `eip155:10143/erc20:${USDC}`,
        amount,
        ...(named ? { facilitatorAddress: named } : {}),
      },
      spendHistory: [],
    },
  });
const codes = (v: Verdict) => v.findings.map((f) => f.code);

describe("x402 payments through Permit2 (TB.3b)", () => {
  it("reads an exact payment as a payment to the payee, not an allowance", async () => {
    const v = await analyze();
    expect(codes(v)).toEqual([]);
    expect(v.decision).toBe("safe");
  });

  it("catches a witness that pays someone else", async () => {
    const v = await analyze({ to: DRAINER });
    expect(codes(v)).toContain("X402_DESTINATION_MISMATCH");
    expect(v.decision).toBe("blocked");
  });

  it("checks an upto ceiling against what the 402 answer asked for", async () => {
    expect(codes(await analyze({ scheme: "upto" }))).toEqual([]);
    const over = await analyze({ scheme: "upto", amount: "5000000" });
    expect(codes(over)).toContain("X402_AMOUNT_MISMATCH");
  });

  it("warns when an upto payment lets another account settle than the 402 names (TB.3f)", async () => {
    const same = await analyze({ scheme: "upto" }, "1000000", FACILITATOR.toLowerCase());
    expect(codes(same)).toEqual([]);
    const other = await analyze({ scheme: "upto" }, "1000000", SHOP);
    expect(other.findings.find((f) => f.code === "X402_FACILITATOR_MISMATCH")?.values).toEqual({
      expected: SHOP,
      actual: getAddress(FACILITATOR),
    });
    expect(other.decision).toBe("caution");
  });

  it("reads a spender that is not an x402 proxy as an allowance, which pays nobody", async () => {
    const v = await analyze({ spender: DRAINER });
    expect(codes(v)).toContain("X402_DESTINATION_MISMATCH");
    expect(v.decision).toBe("blocked");
  });

  it("does not read a witness the proxy would not hash", async () => {
    const v = await analyze({
      witnessTypes: [
        { name: "to", type: "address" },
        { name: "validAfter", type: "uint256" },
        { name: "extra", type: "bytes" },
      ],
    });
    expect(codes(v)).toContain("SIGNATURE_NOT_UNDERSTOOD");
    expect(v.decision).toBe("blocked");
  });

  it("says when the payment has expired", async () => {
    const v = await analyze({ deadline: NOW - 1 });
    expect(codes(v)).toContain("AUTHORIZATION_WOULD_FAIL");
    expect(v.findings.find((f) => f.code === "AUTHORIZATION_WOULD_FAIL")?.details).toMatchObject({
      reason: "expired",
    });
  });
});
