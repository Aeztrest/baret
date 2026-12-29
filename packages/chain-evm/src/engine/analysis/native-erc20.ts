import { type ChainConfig, parseCaip19 } from "@baret/core";
import { type Address, getAddress, isAddress } from "viem";
import type { EvmEffects, TransferEffect } from "./effects.js";

/**
 * Chains whose native balance is also an ERC-20 (TB.12b; Arc, where gas is USDC). One
 * transfer then shows up to three times: as a call's value and as the system's Transfer
 * log, both in raw units (18 decimals), and as the token's own Transfer log (6 decimals).
 * Baret counts it once, as the ERC-20, which is the asset policies and x402 name.
 */
export interface NativeErc20 {
  token: Address;
  emitter: Address;
  /** Raw native units in one base unit of the token. */
  scale: bigint;
}

export function nativeErc20(chain: ChainConfig): NativeErc20 | null {
  if (!chain.nativeErc20) return null;
  const token = parseCaip19(chain.nativeAsset.id)?.assetReference ?? "";
  const { rawDecimals, transferEmitter } = chain.nativeErc20;
  const shift = rawDecimals - chain.nativeAsset.decimals;
  if (!isAddress(token) || !isAddress(transferEmitter) || shift < 0) {
    throw new Error(`${chain.id}: nativeErc20 does not fit nativeAsset`);
  }
  return {
    token: getAddress(token),
    emitter: getAddress(transferEmitter),
    scale: 10n ** BigInt(shift),
  };
}

/** Raw native units as the token's, rounded up: what leaves is never understated. */
export const rawUp = (n: NativeErc20, raw: bigint): bigint => (raw + n.scale - 1n) / n.scale;

/**
 * The same effects with every move of the balance counted once. Per pair of accounts the
 * system's logs and the other two views (a value and a token log are different moves)
 * describe the same money, so the larger total stands: a view a node leaves out never
 * makes a loss smaller.
 */
export function countNativeOnce(
  effects: EvmEffects,
  native: NativeErc20 | null,
  user: Address,
): EvmEffects {
  if (!native) return effects;
  const pairs = new Map<string, { at: TransferEffect; system: bigint; seen: bigint }>();
  const out: TransferEffect[] = [];
  for (const t of effects.transfers) {
    const system = t.token === native.emitter;
    if (t.nft || !(system || t.token === null || t.token === native.token)) {
      out.push(t);
      continue;
    }
    const key = `${t.from}:${t.to}`;
    let pair = pairs.get(key);
    if (!pair) {
      pair = { at: { ...t, token: native.token }, system: 0n, seen: 0n };
      pairs.set(key, pair);
      out.push(pair.at);
    }
    // Compared in raw units, so that many small moves add up before they are rounded.
    if (system) pair.system += t.amount;
    else pair.seen += t.token === null ? t.amount : t.amount * native.scale;
  }
  for (const { at, system, seen } of pairs.values()) {
    const raw = system > seen ? system : seen;
    at.amount = at.from === user ? rawUp(native, raw) : raw / native.scale;
  }
  return { ...effects, transfers: out.filter((t) => t.nft || t.amount > 0n) };
}
