import { type Address, decodeFunctionResult, encodeFunctionData, type Hex, parseAbi } from "viem";
import type { EvmEffects } from "../analysis/effects.js";
import type { TypedDataRequest } from "../request.js";
import type { EvmRpc } from "../rpc.js";
import { explainRevert } from "./reverts.js";

const ABI = parseAbi([
  "function transfer(address to, uint256 value) returns (bool)",
  "function authorizationState(address authorizer, bytes32 nonce) view returns (bool)",
  "function nonceBitmap(address owner, uint256 wordPos) view returns (uint256)",
]);

const AUTHORIZATIONS = new Set(["TransferWithAuthorization", "ReceiveWithAuthorization"]);

/** Why a signed authorization cannot settle; null fields when the reason has none. */
export interface SettlementFailure {
  reason: "reverts" | "nonce-used" | "expired" | "not-yet-valid";
  revertReason: string | null;
  revertError: string | null;
}

const big = (v: unknown): bigint | null => {
  try {
    return typeof v === "string" || typeof v === "number" ? BigInt(v) : null;
  } catch {
    return null;
  }
};

/**
 * Whether an EIP-3009 authorization, or an x402 payment signed through Permit2 (TB.3b),
 * could settle now. A signed
 * authorization is not a transaction, so nothing simulates it; whoever submits it later
 * finds out it fails. This tries what it allows: the validity window against `now`, the
 * nonce against the token's `authorizationState`, and the same transfer, sent by the payer
 * with `eth_call`, which meets the token's own checks (a blacklisted payer or payee, a
 * paused token, too little balance).
 *
 * Null when the message is not an authorization Baret read, or when it would settle.
 * An unreachable node throws, like every other read (fail-closed).
 */
export async function checkSettlement(
  typedData: TypedDataRequest,
  effects: EvmEffects,
  user: Address,
  rpc: EvmRpc,
  block: bigint,
  now: number,
): Promise<SettlementFailure | null> {
  const viaPermit2 = effects.x402Permit2;
  if (!AUTHORIZATIONS.has(typedData.primaryType) && !viaPermit2) return null;
  const paid = effects.transfers.find((t) => t.from === user && t.token !== null && !t.nft);
  if (!paid?.token) return null;
  const m = typedData.message as Record<string, unknown>;
  const fail = (reason: SettlementFailure["reason"]): SettlementFailure => ({
    reason,
    revertReason: null,
    revertError: null,
  });

  // EIP-3009 has validBefore; a Permit2 payment has the permit's deadline and the witness's
  // validAfter.
  const validBefore = viaPermit2 ? viaPermit2.deadline : big(m.validBefore);
  const validAfter = viaPermit2 ? viaPermit2.validAfter : big(m.validAfter);
  if (validBefore !== null && validBefore <= BigInt(now)) return fail("expired");
  if (validAfter !== null && validAfter > BigInt(now)) return fail("not-yet-valid");

  const nonce = typeof m.nonce === "string" && /^0x[0-9a-fA-F]{64}$/.test(m.nonce) ? m.nonce : null;
  // Permit2 keeps unordered nonces as bits: word `nonce >> 8`, bit `nonce & 0xff`.
  const permit2 = viaPermit2 ? (typedData.domain.verifyingContract as Address) : null;
  const [state, transfer] = await Promise.all([
    viaPermit2 && permit2
      ? rpc.call(
          {
            from: user,
            to: permit2,
            data: encodeFunctionData({
              abi: ABI,
              functionName: "nonceBitmap",
              args: [user, viaPermit2.nonce >> 8n],
            }),
            value: 0n,
            gas: null,
          },
          block,
        )
      : nonce
        ? rpc.call(
            {
              from: user,
              to: paid.token,
              data: encodeFunctionData({
                abi: ABI,
                functionName: "authorizationState",
                args: [user, nonce as Hex],
              }),
              value: 0n,
              gas: null,
            },
            block,
          )
        : null,
    rpc.call(
      {
        from: user,
        to: paid.token,
        data: encodeFunctionData({
          abi: ABI,
          functionName: "transfer",
          args: [paid.to, paid.amount],
        }),
        value: 0n,
        gas: null,
      },
      block,
    ),
  ]);
  if (viaPermit2 && state?.ok && state.returnData.length === 66) {
    const word = decodeFunctionResult({
      abi: ABI,
      functionName: "nonceBitmap",
      data: state.returnData,
    });
    if ((word >> (viaPermit2.nonce & 0xffn)) & 1n) return fail("nonce-used");
  } else if (!viaPermit2 && state?.ok && state.returnData.length === 66) {
    // A token without the view answers nothing readable: the nonce is then not judged.
    const used = decodeFunctionResult({
      abi: ABI,
      functionName: "authorizationState",
      data: state.returnData,
    });
    if (used) return fail("nonce-used");
  }
  if (!transfer.ok) {
    const explained = explainRevert(transfer.revertData);
    return {
      reason: "reverts",
      revertReason: explained?.reason ?? transfer.revertReason,
      revertError: explained?.error ?? null,
    };
  }
  return null;
}
