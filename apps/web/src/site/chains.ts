import notServed from "./not-served.json";

/**
 * The chain registry's own files (packages/chains/chains), read one by one: the package index
 * also carries the reported lists and the deployments, which no page needs in its bundle.
 */
export interface ChainFile {
  readonly id: string;
  readonly name: string;
  readonly network: string;
  readonly family: string;
  readonly nativeAsset: { readonly symbol: string };
  readonly wellKnown?: readonly { readonly name: string; readonly address: string }[];
  readonly explorer: { readonly address: string };
  readonly policyFloors: { readonly strict: string; readonly balanced: string };
  readonly features: {
    readonly simulation: "trace" | "preflight";
    readonly spendLimit: "vault" | "policy-signer" | null;
  };
  readonly usdc?: { readonly id: string } | null;
}

const files = import.meta.glob<ChainFile>("../../../../packages/chains/chains/*.json", {
  eager: true,
  import: "default",
});
const ALL: readonly ChainFile[] = Object.values(files).sort((a, b) => a.name.localeCompare(b.name));

/**
 * In the registry, but the API answers `chain_unsupported` for it (GET /v1/chains is the
 * authority). Take the id out of not-served.json when the API serves the chain.
 */
export const NEXT: readonly ChainFile[] = ALL.filter((c) => notServed.includes(c.id));
/** The chains the API serves. */
export const CHAINS: readonly ChainFile[] = ALL.filter((c) => !notServed.includes(c.id));

export const MAINNETS: readonly ChainFile[] = CHAINS.filter((c) => c.network === "mainnet");
export const TESTNETS: readonly ChainFile[] = CHAINS.filter((c) => c.network === "testnet");
export const chainName = (id: string): string => ALL.find((c) => c.id === id)?.name ?? id;

/** The address in a chain's USDC id (`eip155:8453/erc20:0x…`). */
export function usdcOf(id: string): { asset: string; address: string } {
  const asset = CHAINS.find((c) => c.id === id)?.usdc?.id;
  const address = asset?.split("/")[1]?.split(":")[1];
  if (!asset || !address) throw new Error(`no USDC in the registry for ${id}`);
  return { asset, address };
}
