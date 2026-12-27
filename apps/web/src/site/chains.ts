/**
 * The chain registry's own files (packages/chains/chains), read one by one: the package index
 * also carries the reported lists and the deployments, which no page needs in its bundle.
 */
interface ChainFile {
  readonly id: string;
  readonly name: string;
  readonly network: string;
  readonly family: string;
  readonly usdc?: { readonly id: string } | null;
}

const files = import.meta.glob<ChainFile>("../../../../packages/chains/chains/*.json", {
  eager: true,
  import: "default",
});
export const CHAINS: readonly ChainFile[] = Object.values(files).sort((a, b) =>
  a.name.localeCompare(b.name),
);

export const MAINNETS: readonly ChainFile[] = CHAINS.filter((c) => c.network === "mainnet");
export const chainName = (id: string): string => CHAINS.find((c) => c.id === id)?.name ?? id;

/** The address in a chain's USDC id (`eip155:8453/erc20:0x…`). */
export function usdcOf(id: string): { asset: string; address: string } {
  const asset = CHAINS.find((c) => c.id === id)?.usdc?.id;
  const address = asset?.split("/")[1]?.split(":")[1];
  if (!asset || !address) throw new Error(`no USDC in the registry for ${id}`);
  return { asset, address };
}
