import type {
  ChainConfig,
  FindingDraft as CoreFindingDraft,
  GuardPolicy,
  PaymentContext,
  PolicyField,
  ReputationTrustLevel,
  SourceStatus,
} from "@baret/core";
import type { Address, Hex } from "viem";
import type { NormalizedTx } from "../simulation/decode.js";
import type { SettlementFailure } from "../simulation/settlement.js";
import type { CallTrace } from "../simulation/trace.js";
import type { EvmEffects } from "./effects.js";

/**
 * Everything the EVM detectors and policy rules read. Built by the pipeline, which does
 * all the I/O; detectors are pure functions of this object. Ported from Metropolis
 * `analysis/context.ts`, with GuardPolicy v2 and the chain taken from the registry.
 */

/** One EVM chain as the analysis sees it: the registry entry plus deployment facts. */
export interface EvmNetwork {
  chain: ChainConfig;
  chainId: number;
  /** The canonical USDC, from the registry. */
  usdcAddress: Address | null;
  /** Contracts Baret vouches for on this chain (listed + its own deployments + vaults). */
  knownContracts: Address[];
  paymentGuardFactoryAddress: Address | null;
  /** Cleanverse's identity (A-Pass) and asset-policy contracts, when the chain has them. */
  cleanverse: { apass: Address; policy: Address } | null;
}

export interface TokenMeta {
  symbol: string;
  decimals: number;
}

/** A source lookup: the answers, or null when the source did not answer. */
export interface Lookup<T> {
  status: SourceStatus["status"];
  data: Map<Address, T> | null;
}

/** What a reputation provider says about one address (Nansen today; provider-neutral). */
export interface ReputationProfile {
  trustLevel: ReputationTrustLevel;
  flagged: boolean;
  freshWallet: boolean;
  whale: boolean;
}

/** An entry in Baret's on-chain ReputationRegistry. */
export interface RegistryEntry {
  flagged: boolean;
  /** 1 low … 4 critical; 3 and above is a blocklist entry. */
  severity: number;
  reasonCode: string;
}

export const REGISTRY_BLOCKLIST_SEVERITY = 3;

/** An active identity credential (Cleanverse A-Pass), or null when the address has none. */
export interface Credential {
  /** Unix seconds; null when it does not expire. */
  expiresAt: number | null;
  /** ISO 3166-1 alpha-2 codes the credential carries. Can be empty. */
  countries: string[];
  tier: number;
}

export interface DelegateCall {
  /** The contract whose storage and funds the borrowed code runs with. */
  contract: Address;
  codeFrom: Address;
  /** The target is the contract's own EIP-1967 implementation: a standard proxy. */
  standardProxy: boolean;
  /** The call was undone. Still listed, so a proxy is recognised in a failed simulation too. */
  reverted: boolean;
}

export interface EvmContext {
  network: EvmNetwork;
  policy: GuardPolicy;
  now: number;
  user: Address;
  tx: NormalizedTx | null;
  simulation: {
    ran: boolean;
    ok: boolean;
    revertReason: string | null;
    /** The raw revert data, when the node returned it: a typed error can be decoded from it. */
    revertData: Hex | null;
    traced: boolean;
    /** The gas limit the network will charge for: the sender's, else the estimate. */
    gasLimit: bigint | null;
  };
  /**
   * A signed EIP-3009 authorization (an x402 payment) that could not settle now, and why
   * (simulation/settlement.ts); null when it could, or when the request is not one.
   */
  settlement: SettlementFailure | null;
  trace: CallTrace | null;
  effects: EvmEffects;
  delegateCalls: DelegateCall[];
  selfdestructs: Address[];
  /** Touched addresses that hold code. */
  contracts: Address[];
  /** Addresses whose code was read and is empty: wallets. Not read: in neither list. */
  codeless: Address[];
  /** Addresses that receive funds, rights or calls from the user. */
  counterparties: Address[];
  /** Addresses that receive value from the user (compliance applies to these). */
  recipients: Address[];
  /**
   * Wallets paid by the request that had sent nothing and held nothing at the pinned block.
   * Null when a paid wallet could not be read.
   */
  freshAccounts: Address[] | null;
  /**
   * The user's recent history in tokens Baret vouches for (TP.19): the addresses a
   * poisoner copies, and the addresses that left a mark in it without being paid.
   */
  history: PaymentHistory;
  tokens: Map<Address, TokenMeta>;
  /** Balances at the simulation block, base units. Null when the read failed. */
  balancesBefore: { native: bigint | null; tokens: Map<Address, bigint | null> };
  /** The ERC-20 that is the native balance (`nativeErc20`, TB.12b); null on other chains. */
  nativeToken: Address | null;
  /** The network fee in the native asset's base units, null when it cannot be priced. */
  feeWei: bigint | null;
  reputation: Lookup<ReputationProfile>;
  registry: Lookup<RegistryEntry>;
  compliance: Lookup<Credential | null>;
  /** Compliant assets (CVA) the user sends: such a token moves only between credential holders. */
  gatedAssets: Address[];
  payment: PaymentContext | null;
}

/**
 * What the user's recent transfers say, read from the chain (the last `blocks` blocks).
 * Only tokens Baret vouches for count: a fake token can emit a `Transfer` that shows the
 * user "paying" a poisoner's address, so its events never make anyone a past payee.
 */
export interface PaymentHistory {
  status: SourceStatus["status"];
  /** Addresses the user sent a non-zero amount of a trusted token to. */
  pastPayees: Address[];
  /**
   * Addresses in the user's history that the user never paid: the receiver of a zero-value
   * transfer "from" the user (anyone can make one) and whoever sent the user tokens.
   * Poisoners plant their copy exactly this way.
   */
  marks: Address[];
  /** How many blocks were read, ending at the pinned block. */
  blocks: number;
}

/** A finding before the policy decides it, with the rule that produced it when several can. */
export interface FindingDraft extends CoreFindingDraft {
  rule?: PolicyField;
}

export type Detector = (ctx: EvmContext) => FindingDraft[];
