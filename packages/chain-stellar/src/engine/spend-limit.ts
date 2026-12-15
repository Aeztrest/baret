import {
  Account,
  Address,
  Operation,
  StrKey,
  TransactionBuilder,
  type xdr,
} from "@stellar/stellar-sdk";
import { decodeStoredSigner, type StoredSigner, signerKey } from "../wallet/smart-wallet.js";
import type { StellarRpc } from "./rpc.js";
import { type SorobanCall, scAddress } from "./soroban.js";

/**
 * Baret's spend limit on Stellar is a policy signer (`MerchantSpendPolicy`) on a
 * passkey-kit smart wallet. The policy runs inside the wallet's `__check_auth`, which a
 * recording-mode simulation never calls, so the simulation alone would say an over-cap
 * payment runs. This reads the wallet's signers and the merchant's allowance and replays
 * the wallet's and the policy's checks in their order (contracts/stellar
 * merchant-spend-policy `policy__`), as the NEAR adapter does for its vault.
 *
 * Refusals use the vault codes of `@baret/content` shared/reasons where the rule is the
 * same, so a reader sees one wording for one rule on every chain.
 */

/** A token `transfer` out of a contract account: what the policy can approve. */
export interface WalletTransfer {
  token: string;
  wallet: string;
  to: string;
  amount: bigint;
}

export function walletTransfer(call: SorobanCall): WalletTransfer | null {
  if (call.fn !== "transfer" || call.args.length !== 3) return null;
  const [from, to, amount] = call.args as [xdr.ScVal, xdr.ScVal, xdr.ScVal];
  const wallet = from.type === "scvAddress" ? scAddress(from.address) : null;
  const dest = to.type === "scvAddress" ? scAddress(to.address) : null;
  if (!wallet || !dest || !StrKey.isValidContract(wallet) || amount.type !== "scvI128") return null;
  return { token: call.contract, wallet, to: dest, amount: i128(amount) };
}

/** The merchant's allowance, as `get_allowance` and `available_today` return it. */
export interface PolicyAllowance {
  signer: string;
  capPerTx: bigint;
  status: "Active" | "Paused" | "Revoked";
  expiresAt: number;
  availableToday: bigint;
}

const STATUS = ["Active", "Paused", "Revoked"] as const;

/** What the wallet and the policy will decide, from what was read. Pure. */
export function predictRefusal(
  t: WalletTransfer,
  policy: string,
  /** The key that signs (the transaction's source) and the wallet's entry for it. */
  signer: string,
  key: StoredSigner,
  allowance: PolicyAllowance | null,
  now: number,
): string | null {
  // The wallet's own checks (passkey-kit `__check_auth`): expiry, then the key's limits.
  if (key.expiresAt !== null && now > key.expiresAt) return "E_MANDATE_EXPIRED";
  const gates = key.limits?.get(t.token);
  if (gates === undefined) return "E_ASSET_NOT_ALLOWED";
  // Another policy, or none: not Baret's limit to predict.
  if (!gates?.includes(policy)) return null;
  // The policy's checks, in `policy__`'s order.
  if (allowance === null) return "E_RECEIVER_NOT_ALLOWED";
  // The allowance is bound to one key (WrongSigner).
  if (allowance.signer !== signer) return "E_NOT_AGENT";
  if (allowance.status === "Revoked") return "E_MANDATE_REVOKED";
  if (allowance.status === "Paused") return "E_PAUSED";
  if (now > allowance.expiresAt) return "E_MANDATE_EXPIRED";
  if (t.amount > allowance.capPerTx) return "E_PER_TRANSFER_LIMIT";
  if (t.amount > allowance.availableToday) return "E_DAILY_LIMIT";
  return null;
}

/** The wallet's entry for one signer: temporary storage first, as the wallet reads it. */
async function readSigner(
  rpc: StellarRpc,
  wallet: string,
  kind: "Ed25519" | "Policy",
  id: string,
): Promise<StoredSigner | null> {
  const key = signerKey(kind, id);
  const [temp, pers] = await rpc.contractData([
    { contract: wallet, key, durability: "temporary" },
    { contract: wallet, key, durability: "persistent" },
  ]);
  if (temp) return decodeStoredSigner(temp, "Temporary");
  if (pers) return decodeStoredSigner(pers, "Persistent");
  return null;
}

/** NoAllowance in the policy's `PolicyError`. */
const NO_ALLOWANCE = "Error(Contract, #3)";

async function readAllowance(
  rpc: StellarRpc,
  passphrase: string,
  policy: string,
  t: WalletTransfer,
  viewer: string,
): Promise<PolicyAllowance | null> {
  const view = async (fn: string) => {
    const tx = new TransactionBuilder(new Account(viewer, "0"), {
      fee: "100",
      networkPassphrase: passphrase,
    })
      .addOperation(
        Operation.invokeContractFunction({
          contract: policy,
          function: fn,
          args: [new Address(t.wallet).toScVal(), new Address(t.to).toScVal()],
        }),
      )
      .setTimeout(0)
      .build();
    return rpc.simulate(tx);
  };
  const got = await view("get_allowance");
  if (got.error?.includes(NO_ALLOWANCE)) return null;
  if (got.error || !got.result) throw new Error(`get_allowance: ${got.error ?? "no result"}`);
  const avail = await view("available_today");
  if (avail.error || avail.result?.type !== "scvI128") {
    throw new Error(`available_today: ${avail.error ?? "no result"}`);
  }
  return parseAllowance(got.result, i128(avail.result));
}

function i128(v: xdr.ScVal): bigint {
  if (v.type !== "scvI128") throw new Error("not an i128");
  const p = v.i128;
  return (BigInt.asIntN(64, p.hi) << 64n) | BigInt.asUintN(64, p.lo);
}

/** The policy's `Allowance` struct (a map keyed by field name). */
export function parseAllowance(v: xdr.ScVal, availableToday: bigint): PolicyAllowance {
  if (v.type !== "scvMap" || !v.map) throw new Error("allowance is not a struct");
  const field = (name: string) => {
    const e = v.map?.find((x) => x.key.type === "scvSymbol" && x.key.sym.toString() === name);
    if (!e) throw new Error(`allowance has no ${name}`);
    return e.val;
  };
  const signer = field("signer");
  const cap = field("cap_per_tx");
  const status = field("status");
  const expires = field("expires_at");
  if (
    signer.type !== "scvBytes" ||
    cap.type !== "scvI128" ||
    status.type !== "scvU32" ||
    expires.type !== "scvU64"
  ) {
    throw new Error("allowance fields have unexpected types");
  }
  const name = STATUS[status.u32];
  if (!name) throw new Error(`unknown allowance status ${status.u32}`);
  return {
    signer: StrKey.encodeEd25519PublicKey(Buffer.from(signer.bytes.toBytes())),
    capPerTx: i128(cap),
    status: name,
    expiresAt: Number(expires.u64),
    availableToday,
  };
}

/**
 * The refusal the wallet will give this transfer, when Baret's policy decides it; null:
 * the policy would approve it, or the transfer is not one the policy decides (no policy
 * on the wallet, an admin key, a key gated by another policy, a key the wallet does not
 * hold: the simulation's reading stands). Throws when the state cannot be read: the
 * caller fails closed.
 */
export async function spendLimitRefusal(
  rpc: StellarRpc,
  passphrase: string,
  policy: string,
  t: WalletTransfer,
  signerKeyId: string,
  now: number,
): Promise<string | null> {
  const [installed, key] = await Promise.all([
    readSigner(rpc, t.wallet, "Policy", policy),
    readSigner(rpc, t.wallet, "Ed25519", signerKeyId),
  ]);
  if (!installed || !key || key.limits === null) return null;
  const gates = key.limits.get(t.token);
  const allowance = gates?.includes(policy)
    ? await readAllowance(rpc, passphrase, policy, t, signerKeyId)
    : null;
  return predictRefusal(t, policy, signerKeyId, key, allowance, now);
}
