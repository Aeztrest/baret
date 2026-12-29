import {
  type Caip2,
  type ChainConfig,
  caip2Schema,
  chainConfigSchema,
  type PolicyChainContext,
} from "@baret/core";
import { z } from "zod";
import arbitrum from "../chains/arbitrum.json" with { type: "json" };
import arc from "../chains/arc.json" with { type: "json" };
import avalanche from "../chains/avalanche.json" with { type: "json" };
import base from "../chains/base.json" with { type: "json" };
import bnb from "../chains/bnb.json" with { type: "json" };
import ethereum from "../chains/ethereum.json" with { type: "json" };
import hyperevm from "../chains/hyperevm.json" with { type: "json" };
import monad from "../chains/monad.json" with { type: "json" };
import monadTestnet from "../chains/monad-testnet.json" with { type: "json" };
import near from "../chains/near.json" with { type: "json" };
import nearTestnet from "../chains/near-testnet.json" with { type: "json" };
import optimism from "../chains/optimism.json" with { type: "json" };
import polygon from "../chains/polygon.json" with { type: "json" };
import stellarPubnet from "../chains/stellar-pubnet.json" with { type: "json" };
import stellarTestnet from "../chains/stellar-testnet.json" with { type: "json" };
import metamaskDelegation from "../delegation/metamask.json" with { type: "json" };
import monadTestnetDeployments from "../deployments/monad-testnet.json" with { type: "json" };
import nearMainnetDeployments from "../deployments/near-mainnet.json" with { type: "json" };
import nearTestnetDeployments from "../deployments/near-testnet.json" with { type: "json" };
import stellarPubnetDeployments from "../deployments/stellar-pubnet.json" with { type: "json" };
import stellarTestnetDeployments from "../deployments/stellar-testnet.json" with { type: "json" };
import x402Evm from "../facilitators/x402-evm.json" with { type: "json" };
import ofacSdn from "../reported/ofac-sdn.json" with { type: "json" };

/**
 * The registry of supported chains and of Baret's contract deployments (ADR-0003, rule 5
 * in CLAUDE.md: addresses are data). Every entry is validated when this module loads, so a
 * bad JSON edit fails every test and every boot. docs/chains/README.md lists each chain.
 */

export const deployedContractSchema = z
  .object({
    address: z.string().min(1),
    /** Block, ledger or similar where it was deployed; null when not recorded. */
    block: z.number().int().nonnegative().nullable(),
    txHash: z.string().nullable(),
    /** Where the source lives (repository path, or this repo's contracts/). */
    source: z.string().min(1),
    /** Source verified on the chain's explorer / Sourcify. */
    sourceVerified: z.boolean(),
    /** Date the code was last seen on chain (YYYY-MM-DD). */
    checkedOnChain: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .strict();

/**
 * An address the web app's demo sites use (ADR-0010). `listed`: Baret vouches for it
 * (it joins the chain's known contracts); an attack contract or a reported wallet is
 * never listed. `kind: "account"` is a plain wallet (no code).
 */
export const showcaseEntrySchema = z
  .object({
    address: z.string().min(1),
    kind: z.enum(["contract", "account"]),
    listed: z.boolean(),
    /** On Baret's reported list for chains with no on-chain registry yet (NEAR). */
    reported: z.boolean().optional(),
    /** The reason code a reported entry carries. */
    reportedAs: z
      .string()
      .regex(/^[A-Z][A-Z0-9_]*$/)
      .optional(),
    role: z.string().min(1),
    source: z.string().min(1).nullable(),
    checkedOnChain: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .strict();

const contractName = z.string().regex(/^[A-Z][A-Za-z0-9]*$/);

export const deploymentsSchema = z
  .object({
    chain: caip2Schema,
    contracts: z.record(contractName, deployedContractSchema),
    /** Demo-site contracts and wallets (NEAR mainnet: the ADR-0014 demo accounts). */
    showcase: z.record(contractName, showcaseEntrySchema).optional(),
  })
  .strict();

/**
 * A public list of addresses Baret blocks on every chain of a family (TB.2), rebuilt whole
 * by `tooling/reported-refresh.mjs`. Only sources whose licence lets the list sit in this
 * repository are kept here.
 */
export const reportedListSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    name: z.string().min(1),
    url: z.url(),
    licence: z.string().min(1),
    family: z.enum(["evm", "near", "stellar", "casper"]),
    /** The registry reasonCode every entry carries. */
    reasonCode: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
    /** The source's own publication date, and the day Baret fetched it. */
    published: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    fetchedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    entries: z
      .array(
        z
          .object({
            address: z.string().min(1),
            sdnUid: z.number().int().positive().optional(),
            name: z.string(),
            programs: z.array(z.string()),
            coins: z.array(z.string()),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export type ReportedList = z.infer<typeof reportedListSchema>;

export type DeployedContract = z.infer<typeof deployedContractSchema>;
export type ShowcaseEntry = z.infer<typeof showcaseEntrySchema>;
export type Deployments = z.infer<typeof deploymentsSchema>;

const RAW_CHAINS: unknown[] = [
  monadTestnet,
  monad,
  ethereum,
  base,
  arbitrum,
  optimism,
  polygon,
  bnb,
  avalanche,
  arc,
  hyperevm,
  nearTestnet,
  near,
  stellarTestnet,
  stellarPubnet,
];
const RAW_DEPLOYMENTS: unknown[] = [
  monadTestnetDeployments,
  nearTestnetDeployments,
  nearMainnetDeployments,
  stellarTestnetDeployments,
  stellarPubnetDeployments,
];

export const CHAINS: readonly ChainConfig[] = RAW_CHAINS.map((c) => chainConfigSchema.parse(c));
const DEPLOYMENTS: readonly Deployments[] = RAW_DEPLOYMENTS.map((d) => deploymentsSchema.parse(d));
export const REPORTED_LISTS: readonly ReportedList[] = [ofacSdn].map((l) =>
  reportedListSchema.parse(l),
);

const byId = new Map(CHAINS.map((c) => [c.id, c]));
const deploymentsById = new Map(DEPLOYMENTS.map((d) => [d.chain, d]));

/** The chain's registry entry, or null when Baret does not know it. */
export function getChain(id: string): ChainConfig | null {
  return byId.get(id) ?? null;
}

/** Baret's contracts on a chain ({} when none are deployed there). */
export function getDeployments(chain: Caip2): Deployments["contracts"] {
  return deploymentsById.get(chain)?.contracts ?? {};
}

export function getDeployment(chain: Caip2, name: string): DeployedContract | null {
  return getDeployments(chain)[name] ?? null;
}

/** The demo sites' addresses on a chain ({} when the chain has none). */
export function getShowcase(chain: Caip2): Readonly<Record<string, ShowcaseEntry>> {
  return deploymentsById.get(chain)?.showcase ?? {};
}

/**
 * The contracts Baret vouches for on a chain: its own deployments and the listed demo
 * contracts. The engine treats them as known (no unknown-contract finding).
 */
export function knownAddresses(chain: Caip2): string[] {
  const own = Object.values(getDeployments(chain)).map((d) => d.address);
  const demo = Object.values(getShowcase(chain))
    .filter((e) => e.listed)
    .map((e) => e.address);
  return [...own, ...demo];
}

/**
 * The addresses Baret's reported list blocks on a chain (ADR-0021): the showcase entries
 * marked `reported`, then every public list for the chain's family (TB.2). Address → reason
 * code; an address on two lists keeps the first reason.
 */
export function reportedAddresses(chain: Caip2): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of Object.values(getShowcase(chain))) {
    if (e.reported) out.set(e.address, e.reportedAs ?? "REPORTED");
  }
  const family = getChain(chain)?.family;
  for (const list of REPORTED_LISTS) {
    if (list.family !== family) continue;
    for (const e of list.entries) if (!out.has(e.address)) out.set(e.address, list.reasonCode);
  }
  return out;
}

/**
 * Contracts Baret does not own but treats as known on a chain: the wrapped native token
 * and the chain's `wellKnown` entries (Permit2, DEX routers), each sourced in the chain file.
 */
export function wellKnownContracts(chain: Caip2): string[] {
  const c = getChain(chain);
  if (!c) return [];
  const wrapped = c.wrappedNative ? [c.wrappedNative.id.split(":").pop() as string] : [];
  return [...wrapped, ...(c.wellKnown ?? []).map((w) => w.address)];
}

const facilitatorListSchema = z
  .object({
    family: z.enum(["evm"]),
    retrieved: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    accounts: z.array(
      z
        .object({
          address: z.string().regex(/^0x[0-9a-f]{40}$/),
          name: z.string().min(1),
          source: z.string().min(1),
        })
        .strict(),
    ),
  })
  .strict();
const X402_FACILITATORS = facilitatorListSchema.parse(x402Evm);
const facilitatorOf = new Map(X402_FACILITATORS.accounts.map((a) => [a.address, a.name]));

/**
 * The x402 facilitator an account is known to settle for (TB.24d-2), or null. Only a name
 * for what settled: being listed is no reason to trust a payment, and not being listed no
 * reason to refuse one. The list is built by `tooling/x402-facilitators.mjs`; an EVM
 * account is the same key on every chain.
 */
export function x402Facilitator(chain: Caip2, account: string): string | null {
  if (getChain(chain)?.family !== X402_FACILITATORS.family) return null;
  return facilitatorOf.get(account.toLowerCase()) ?? null;
}

const evmAddress = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const delegationFrameworkSchema = z
  .object({
    $comment: z.string(),
    name: z.string().min(1),
    version: z.string().min(1),
    source: z.string().min(1),
    checkedOnChain: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    chains: z.array(z.string()),
    manager: evmAddress,
    enforcers: z
      .object({
        erc20TransferAmount: evmAddress,
        allowedCalldata: evmAddress,
        redeemer: evmAddress,
        timestamp: evmAddress,
        exactExecution: evmAddress,
        limitedCalls: evmAddress,
      })
      .strict(),
  })
  .strict();
export type DelegationFramework = z.infer<typeof delegationFrameworkSchema>;
const METAMASK_DELEGATION = delegationFrameworkSchema.parse(metamaskDelegation);

/** The ERC-7710 framework whose signed delegations Baret can read on this chain, or null. */
export function delegationFramework(chain: Caip2): DelegationFramework | null {
  return METAMASK_DELEGATION.chains.includes(chain) ? METAMASK_DELEGATION : null;
}

/** The name of a chain variable: CHAIN_<envSlug>_<suffix> (docs/operations/environments.md §2). */
export function chainEnvName(chain: ChainConfig, suffix: string): string {
  return `CHAIN_${chain.envSlug}_${suffix}`;
}

/**
 * The chains a deployment serves: those whose RPC URL variable is set. A chain that is
 * not configured is simply not offered; it is never served with a guessed default.
 */
export function enabledChains(env: Record<string, string | undefined>): ChainConfig[] {
  return CHAINS.filter((c) => (env[chainEnvName(c, "RPC_URL")] ?? "").trim() !== "");
}

/** What `createPolicy()` needs to fill a template for this chain. */
export function policyContext(chain: ChainConfig): PolicyChainContext {
  const floors: PolicyChainContext["native"] = {
    id: chain.nativeAsset.id,
    decimals: chain.nativeAsset.decimals,
    floors: {},
  };
  if (chain.policyFloors.strict !== null) floors.floors.strict = chain.policyFloors.strict;
  if (chain.policyFloors.balanced !== null) floors.floors.balanced = chain.policyFloors.balanced;
  return {
    paymentAssets: chain.usdc ? [{ id: chain.usdc.id, decimals: chain.usdc.decimals }] : [],
    native: floors,
  };
}
