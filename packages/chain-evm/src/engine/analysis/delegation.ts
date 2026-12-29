import type { DelegationFramework } from "@baret/chains";
import { type Address, getAddress, type Hex, isAddress, isHex, size, slice, toHex } from "viem";
import type { TypedDataRequest } from "../request.js";

/**
 * What a signed ERC-7710 delegation lets its delegate do (TB.3g). A delegation without
 * caveats hands over the whole account, and each caveat takes something away. So a caveat
 * Baret does not know can be ignored (it can only narrow what is left), but one that
 * bounds the account to something Baret can judge has to be there:
 *
 *   call        exactly one call, once (ExactExecution with LimitedCalls 1). It can be
 *               simulated like a transaction of the account's own.
 *   transfers   transfers of one token up to a total (ERC20TransferAmount), to one payee
 *               when the call data caveats fix it; null when the delegate chooses.
 */
export type DelegationGrant =
  | { kind: "call"; to: Address; value: bigint; data: Hex }
  | { kind: "transfers"; token: Address; max: bigint; payee: Address | null };

export interface ReadDelegation {
  grant: DelegationGrant;
  /** Who may redeem it; null when anyone may. */
  redeemers: Address[] | null;
  /** The chain's time must be past this; 0: no lower bound. */
  notBefore: bigint;
  /** The chain's time must be before this; null: it never expires. */
  expiresAt: bigint | null;
  manager: Address;
}

const DELEGATION =
  "delegate:address,delegator:address,authority:bytes32,caveats:Caveat[],salt:uint256";
const CAVEAT = "enforcer:address,terms:bytes";
/** The framework's "any delegate" marker and its root authority (DelegationManager.sol). */
export const ANY_DELEGATE = "0x0000000000000000000000000000000000000a11";
const ROOT_AUTHORITY = `0x${"ff".repeat(32)}`;
/** `transfer(address,uint256)`: 4 bytes of selector, then two words. */
const TRANSFER_BYTES = 68;

const address = (v: unknown): Address | null =>
  typeof v === "string" && isAddress(v, { strict: false }) ? getAddress(v) : null;

/** Whether the message is this framework's `Delegation`, whatever it grants. */
export function isDelegation(signed: TypedDataRequest): boolean {
  const fields = (name: string) =>
    (signed.types[name] ?? []).map((f) => `${f.name}:${f.type}`).join(",");
  return (
    signed.primaryType === "Delegation" &&
    fields("Delegation") === DELEGATION &&
    fields("Caveat") === CAVEAT
  );
}

/**
 * Null when the delegation is not one Baret can bound: another manager, authority passed on
 * from somebody else's delegation, no limit Baret knows, or terms the caveat's own contract would
 * refuse. The caller treats the message as unread (fail-closed). `signed` is the signed part
 * of the request (`signedPart`).
 */
export function readDelegation(
  signed: TypedDataRequest,
  framework: DelegationFramework | null,
): ReadDelegation | null {
  if (!framework || !isDelegation(signed)) return null;
  const manager = address(signed.domain.verifyingContract);
  if (manager === null || manager !== getAddress(framework.manager)) return null;
  const m = signed.message;
  const delegate = address(m.delegate);
  if (!delegate || address(m.delegator) !== getAddress(signed.signer)) return null;
  // Any other authority passes on a delegation the signer was given: the money is not theirs.
  if (String(m.authority).toLowerCase() !== ROOT_AUTHORITY || !Array.isArray(m.caveats)) {
    return null;
  }

  const known = framework.enforcers;
  let token: Address | null = null;
  let max: bigint | null = null;
  let redeemers = delegate.toLowerCase() === ANY_DELEGATE ? null : [delegate];
  let notBefore = 0n;
  let expiresAt: bigint | null = null;
  const callData = new Map<number, number>();
  let call: Extract<DelegationGrant, { kind: "call" }> | null = null;
  let calls: bigint | null = null;

  for (const raw of m.caveats as { enforcer?: unknown; terms?: unknown }[]) {
    const enforcer = address(raw?.enforcer);
    const terms = raw?.terms;
    if (!enforcer || !isHex(terms) || terms.length % 2 !== 0) return null;
    const bytes = size(terms);
    switch (enforcer) {
      case known.erc20TransferAmount: {
        if (bytes !== 52) return null;
        const limited = getAddress(slice(terms, 0, 20));
        const limit = BigInt(slice(terms, 20));
        // Two tokens at once: nothing satisfies both.
        if (token !== null && token !== limited) return null;
        token = limited;
        max = max === null || limit < max ? limit : max;
        break;
      }
      case known.allowedCalldata: {
        if (bytes < 33) return null;
        const start = BigInt(slice(terms, 0, 32));
        const value = slice(terms, 32);
        if (start + BigInt(size(value)) > BigInt(TRANSFER_BYTES)) return null;
        const at = Number(start);
        for (const [i, byte] of hexBytes(value).entries()) {
          if ((callData.get(at + i) ?? byte) !== byte) return null;
          callData.set(at + i, byte);
        }
        break;
      }
      case known.exactExecution: {
        // target (20), value (32), then the call data, packed.
        if (bytes < 52) return null;
        const data = bytes === 52 ? "0x" : slice(terms, 52);
        call = {
          kind: "call",
          to: getAddress(slice(terms, 0, 20)),
          value: BigInt(slice(terms, 20, 52)),
          data,
        };
        break;
      }
      case known.limitedCalls: {
        if (bytes !== 32) return null;
        const limit = BigInt(terms);
        if (calls === null || limit < calls) calls = limit;
        break;
      }
      case known.redeemer: {
        if (bytes === 0 || bytes % 20 !== 0) return null;
        const listed = Array.from({ length: bytes / 20 }, (_, i) =>
          getAddress(slice(terms, i * 20, (i + 1) * 20)),
        );
        redeemers = redeemers === null ? listed : redeemers.filter((r) => listed.includes(r));
        break;
      }
      case known.timestamp: {
        if (bytes !== 32) return null;
        const after = BigInt(slice(terms, 0, 16));
        const before = BigInt(slice(terms, 16, 32));
        if (after > notBefore) notBefore = after;
        if (before > 0n && (expiresAt === null || before < expiresAt)) expiresAt = before;
        break;
      }
    }
  }
  // Nobody is both the delegate and a listed redeemer, or it may be used zero times.
  if (redeemers?.length === 0 || calls === 0n) return null;
  let grant: DelegationGrant | null = null;
  // The same call allowed more than once is not one call: its total is not simulated.
  if (call !== null && calls === 1n) grant = call;
  else if (token !== null && max !== null) {
    grant = { kind: "transfers", token, max, payee: pinnedPayee(callData) };
  }
  return grant && { grant, redeemers, notBefore, expiresAt, manager };
}

const hexBytes = (v: Hex): number[] =>
  Array.from({ length: size(v) }, (_, i) => Number.parseInt(v.slice(2 + i * 2, 4 + i * 2), 16));

/** The recipient word of `transfer`, when the caveats fix its last 20 bytes. */
function pinnedPayee(callData: ReadonlyMap<number, number>): Address | null {
  const word = Array.from({ length: 20 }, (_, i) => callData.get(16 + i));
  if (word.some((b) => b === undefined)) return null;
  return getAddress(toHex(Uint8Array.from(word as number[])));
}
