import { type Address, decodeFunctionData, getAddress, type Hex, parseAbi } from "viem";
import { describe, expect, it } from "vitest";
import type { EvmEffects } from "../analysis/effects.js";
import type { TypedDataRequest } from "../request.js";
import type { CallOutcome, CallParams, EvmRpc } from "../rpc.js";
import { checkSettlement } from "./settlement.js";

const USDC = getAddress("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
const PAYER = getAddress("0x00000000000000000000000000000000000000a1");
const SHOP = getAddress("0x00000000000000000000000000000000000000b2");
const NONCE = `0x${"7b".repeat(32)}`;
const NOW = 1_800_000_000;
const ABI = parseAbi([
  "function transfer(address to, uint256 value) returns (bool)",
  "function authorizationState(address authorizer, bytes32 nonce) view returns (bool)",
]);

const word = (v: boolean): Hex => `0x${(v ? "1" : "0").padStart(64, "0")}`;

/** A node whose token answers `authorizationState` and `transfer` as told; records the calls. */
function rpc(over: { used?: boolean; transfer?: CallOutcome } = {}) {
  const calls: CallParams[] = [];
  const node = {
    async call(p: CallParams): Promise<CallOutcome> {
      calls.push(p);
      const { functionName } = decodeFunctionData({ abi: ABI, data: p.data });
      if (functionName === "authorizationState") {
        return { ok: true, returnData: word(over.used ?? false) };
      }
      return over.transfer ?? { ok: true, returnData: word(true) };
    },
  } as unknown as EvmRpc;
  return { node, calls };
}

const authorization = (message: Record<string, unknown> = {}): TypedDataRequest =>
  ({
    signer: PAYER,
    domain: { name: "USD Coin", version: "2", chainId: 8453, verifyingContract: USDC },
    types: {},
    primaryType: "TransferWithAuthorization",
    message: {
      from: PAYER,
      to: SHOP,
      value: "10000",
      validAfter: "0",
      validBefore: String(NOW + 600),
      nonce: NONCE,
      ...message,
    },
  }) as TypedDataRequest;

const effects = (to: Address = SHOP): EvmEffects =>
  ({
    approvals: [],
    transfers: [{ token: USDC, from: PAYER, to, amount: 10_000n, nft: false }],
    ownership: [],
    paidAddresses: [to],
    operationCount: 1,
    source: "typed-data",
  }) as unknown as EvmEffects;

describe("whether an x402 authorization could settle", () => {
  it("passes one the token would honour, after trying the same transfer from the payer", async () => {
    const { node, calls } = rpc();
    expect(await checkSettlement(authorization(), effects(), PAYER, node, 1n, NOW)).toBeNull();
    const transfer = calls.find(
      (c) => decodeFunctionData({ abi: ABI, data: c.data }).functionName === "transfer",
    );
    expect(transfer?.from).toBe(PAYER);
    expect(transfer?.to).toBe(USDC);
    expect(decodeFunctionData({ abi: ABI, data: transfer?.data as Hex }).args).toEqual([
      SHOP,
      10_000n,
    ]);
  });

  it("reports the token's refusal (a blacklisted payee) with its reason", async () => {
    const { node } = rpc({
      transfer: {
        ok: false,
        revertReason: "Blacklistable: account is blacklisted",
        revertData: null,
      },
    });
    expect(await checkSettlement(authorization(), effects(), PAYER, node, 1n, NOW)).toEqual({
      reason: "reverts",
      revertReason: "Blacklistable: account is blacklisted",
      revertError: null,
    });
  });

  it("reports a used nonce, an expired window and one that has not opened", async () => {
    expect(
      (await checkSettlement(authorization(), effects(), PAYER, rpc({ used: true }).node, 1n, NOW))
        ?.reason,
    ).toBe("nonce-used");
    const expired = authorization({ validBefore: String(NOW) });
    expect((await checkSettlement(expired, effects(), PAYER, rpc().node, 1n, NOW))?.reason).toBe(
      "expired",
    );
    const early = authorization({ validAfter: String(NOW + 60) });
    expect((await checkSettlement(early, effects(), PAYER, rpc().node, 1n, NOW))?.reason).toBe(
      "not-yet-valid",
    );
  });

  it("leaves other messages alone", async () => {
    const permit = { ...authorization(), primaryType: "Permit" } as TypedDataRequest;
    const { node, calls } = rpc();
    expect(await checkSettlement(permit, effects(), PAYER, node, 1n, NOW)).toBeNull();
    expect(calls).toEqual([]);
  });
});
