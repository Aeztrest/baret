import { getChain } from "@baret/chains";
import { approve as copy } from "@baret/content";
import { fromBaseUnits } from "@baret/core";

const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);

/**
 * An approval's amount as the e-mail wrote it: in the asset's own units when the chain's
 * settings know it (USDC, the native asset), else in base units, said so.
 */
export function assetAmount(
  chainId: string,
  asset: string,
  amount: string,
): { amount: string; asset: string } {
  const chain = getChain(chainId);
  const meta = [chain?.usdc, chain?.nativeAsset].find(
    (a) => a?.id.toLowerCase() === asset.toLowerCase(),
  );
  return meta
    ? { amount: fromBaseUnits(amount, meta.decimals), asset: meta.symbol }
    : { amount, asset: fill(copy.rawAsset, { asset }) };
}

/** The chain's name from its settings; the CAIP-2 id when Baret does not know it. */
export const chainName = (chainId: string): string => getChain(chainId)?.name ?? chainId;
