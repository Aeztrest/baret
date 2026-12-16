import {
  type EvmCall,
  evmWallet,
  localSigner,
  paymentGuardPay,
  permit2Approval,
  type X402Offer,
} from "@baret/chain-evm/wallet";
import {
  agentKey,
  type StellarCall,
  type StellarWallet,
  stellarWallet,
  usdcContract,
} from "@baret/chain-stellar/wallet";
import type { ChainConfig, Family } from "@baret/guard";
import type { ChainWallet } from "./wallet.js";
import type { X402Wallet } from "./x402.js";

/**
 * What the CLI needs from a family: its wallet from the environment and its calls from
 * flags. One entry per family that `chain-<family>/wallet` serves; a chain of any other
 * family is refused with a plain message. The family's own code stays in its adapter.
 */

export class UsageError extends Error {}

export type CallFlags = { to?: string; data?: string; value?: string; xdr?: string };
export type PayFlags = {
  vault?: string;
  merchant?: string;
  amount?: string;
  ref?: string;
  token?: string;
};

type AnyWallet = ChainWallet<unknown> & X402Wallet<never>;

export interface FamilyCli {
  wallet(chain: ChainConfig, env: NodeJS.ProcessEnv): AnyWallet;
  call(flags: CallFlags): unknown;
  /** The family's spend-limit payment, as a call made by `wallet`. */
  pay(flags: PayFlags, wallet: AnyWallet): unknown;
  /**
   * The bounded token approval x402 `upto` needs (EVM: to Permit2), with the allowance
   * Baret should see for it; absent where the family has none.
   */
  permit2Approve?(
    flags: PayFlags,
    chain: ChainConfig,
  ): { call: unknown; spender: string; asset: string; amount: bigint };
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
  permit2Approve(flags, chain) {
    const token = evmAddress(flags.token, "token");
    const amount = wholeNumber(flags.amount, "amount");
    try {
      return { ...permit2Approval(chain.id, token, amount), amount };
    } catch (err) {
      throw new UsageError((err as Error).message);
    }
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

function rpcUrlOf(chain: ChainConfig, env: NodeJS.ProcessEnv): string {
  const url = env.BARET_RPC_URL ?? chain.publicRpcUrl;
  if (!url) throw new UsageError(`no RPC for ${chain.id}: set BARET_RPC_URL`);
  return url;
}

/**
 * Stellar: the agent's key signs as the transaction's source; with BARET_STELLAR_WALLET
 * it is a limited signer of that smart wallet, whose payments and x402 go out of it.
 */
const stellar: FamilyCli = {
  wallet(chain, env) {
    const secret = env.BARET_AGENT_PRIVATE_KEY;
    if (!secret) throw new UsageError("no signer: set BARET_AGENT_PRIVATE_KEY");
    let key: ReturnType<typeof agentKey>;
    try {
      key = agentKey(secret);
    } catch {
      throw new UsageError("BARET_AGENT_PRIVATE_KEY is not a Stellar S… secret seed");
    }
    const smartWallet = env.BARET_STELLAR_WALLET;
    try {
      const wallet = stellarWallet({
        chain: chain.id as "stellar:testnet" | "stellar:pubnet",
        key,
        rpcUrl: rpcUrlOf(chain, env),
        ...(smartWallet ? { smartWallet } : {}),
      });
      return wallet as unknown as AnyWallet;
    } catch (err) {
      if (err instanceof UsageError) throw err;
      throw new UsageError(err instanceof Error ? err.message : String(err));
    }
  },
  call(flags): StellarCall {
    if (flags.to || flags.data || flags.value) {
      throw new UsageError("--to, --data and --value are EVM flags; on Stellar give --xdr");
    }
    if (!flags.xdr) throw new UsageError("--xdr <base64 transaction> is required on Stellar");
    return { xdr: flags.xdr };
  },
  pay(flags, wallet): Promise<StellarCall> {
    if (flags.vault || flags.ref) {
      throw new UsageError("on Stellar the vault is BARET_STELLAR_WALLET, and there is no --ref");
    }
    const w = wallet as unknown as StellarWallet;
    if (w.address === w.agent) {
      throw new UsageError("pay goes through the smart wallet: set BARET_STELLAR_WALLET");
    }
    const token = flags.token ?? usdcContract(w.chain);
    if (!token) throw new UsageError(`--token is required: ${w.chain} lists no USDC`);
    if (!flags.merchant) throw new UsageError("--merchant is required");
    return w.transfer({ token, to: flags.merchant, amount: wholeNumber(flags.amount, "amount") });
  },
};

export const FAMILIES: Partial<Record<Family, FamilyCli>> = { evm, stellar };

export type { X402Offer };
