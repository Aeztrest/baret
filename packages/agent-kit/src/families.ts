import {
  type EvmCall,
  evmWallet,
  localSigner,
  paymentGuardPay,
  type X402Offer,
} from "@baret/chain-evm/wallet";
import type { ChainConfig, Family } from "@baret/guard";
import type { ChainWallet } from "./wallet.js";
import type { X402Wallet } from "./x402.js";

/**
 * What the CLI needs from a family: its wallet from the environment and its calls from
 * flags. One entry per family that `chain-<family>/wallet` serves; a chain of any other
 * family is refused with a plain message. The family's own code stays in its adapter.
 */

export class UsageError extends Error {}

export type CallFlags = { to?: string; data?: string; value?: string };
export type PayFlags = { vault?: string; merchant?: string; amount?: string; ref?: string };

export interface FamilyCli {
  wallet(chain: ChainConfig, env: NodeJS.ProcessEnv): ChainWallet<unknown> & X402Wallet<never>;
  call(flags: CallFlags): unknown;
  /** The family's spend-limit payment, as a call. */
  pay(flags: PayFlags): unknown;
}

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const HEX = /^0x[0-9a-fA-F]*$/;

export function wholeNumber(value: string | undefined, flag: string): bigint {
  if (!value || !/^\d+$/.test(value)) {
    throw new UsageError(`--${flag} must be a whole number of base units`);
  }
  return BigInt(value);
}

function evmAddress(value: string | undefined, flag: string): `0x${string}` {
  if (!value || !EVM_ADDRESS.test(value)) throw new UsageError(`--${flag} must be a 0x address`);
  return value as `0x${string}`;
}

const evm: FamilyCli = {
  wallet(chain, env) {
    const key = env.BARET_AGENT_PRIVATE_KEY;
    if (!key) throw new UsageError("no signer: set BARET_AGENT_PRIVATE_KEY");
    if (!/^0x[0-9a-fA-F]{64}$/.test(key)) {
      throw new UsageError("BARET_AGENT_PRIVATE_KEY is not a 32-byte 0x hex key");
    }
    const rpcUrl = env.BARET_RPC_URL ?? chain.publicRpcUrl;
    const wallet = evmWallet({
      chain: chain.id,
      signer: localSigner(key as `0x${string}`),
      ...(rpcUrl ? { rpcUrl } : {}),
    });
    // The CLI hands calls and offers back to the same wallet that made them.
    return wallet as unknown as ChainWallet<unknown> & X402Wallet<never>;
  },
  call(flags): EvmCall {
    if (flags.data !== undefined && !HEX.test(flags.data)) {
      throw new UsageError("--data must be 0x hex");
    }
    return {
      to: evmAddress(flags.to, "to"),
      ...(flags.data ? { data: flags.data as `0x${string}` } : {}),
      ...(flags.value !== undefined ? { value: wholeNumber(flags.value, "value") } : {}),
    };
  },
  pay(flags): EvmCall {
    if (!flags.ref) throw new UsageError("--ref is required");
    return paymentGuardPay({
      vault: evmAddress(flags.vault, "vault"),
      merchant: evmAddress(flags.merchant, "merchant"),
      amount: wholeNumber(flags.amount, "amount"),
      reference: flags.ref,
    });
  },
};

export const FAMILIES: Partial<Record<Family, FamilyCli>> = { evm };

export type { X402Offer };
