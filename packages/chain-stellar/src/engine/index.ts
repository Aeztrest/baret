import { type ChainConfig, type ChainHealth, type EngineAdapter, parseCaip19 } from "@baret/core";
import { Asset, StrKey } from "@stellar/stellar-sdk";
import { PASSPHRASES } from "./decode.js";
import { analyzeStellar, type StellarDeps } from "./pipeline.js";
import { stellarRequestSchema } from "./request.js";

export { decodeEnvelope, PASSPHRASES } from "./decode.js";
export { HorizonHistory, STELLAR_HISTORY_API, type StellarHistory } from "./history.js";
export { looksAlike } from "./lookalike.js";
export {
  analyzeStellar,
  assetCaip19,
  FRESH_LEDGERS,
  type StellarDeps,
  stroops,
  units,
} from "./pipeline.js";
export { type StellarRequest, stellarRequestSchema } from "./request.js";
export {
  BASE_RESERVE,
  type ContractDataKey,
  type ContractKind,
  JsonStellarRpc,
  type Simulation,
  type StellarAccount,
  type StellarRpc,
  type StellarTrustline,
} from "./rpc.js";
export type { ContractEvent } from "./soroban.js";
export {
  type PolicyAllowance,
  predictRefusal,
  spendLimitRefusal,
  type WalletTransfer,
  walletTransfer,
} from "./spend-limit.js";

/** Public nodes that take over when a network's own endpoint is rate limited or down. */
export const STELLAR_FALLBACK_RPC: Record<string, readonly string[]> = {
  "stellar:pubnet": [
    "https://rpc.lightsail.network",
    "https://soroban-rpc.mainnet.stellar.gateway.fm",
  ],
};

export const STELLAR_ADAPTER_VERSION = "0.3.0";

/**
 * An x402 entry names its asset by contract (C…). The chain's USDC is `asset:USDC-…` to
 * Baret's policies, by its Stellar Asset Contract; any other token is `sep41:C…`.
 */
export function x402Asset(chain: Pick<ChainConfig, "id" | "usdc">, contract: string): string {
  const ref = chain.usdc ? parseCaip19(chain.usdc.id)?.assetReference : undefined;
  const [code, issuer] = ref?.split("-") ?? [];
  const passphrase = PASSPHRASES[chain.id];
  if (chain.usdc && code && issuer && passphrase && StrKey.isValidContract(contract)) {
    if (new Asset(code, issuer).contractId(passphrase) === contract) return chain.usdc.id;
  }
  return `${chain.id}/sep41:${contract}`;
}

/**
 * The Stellar family's EngineAdapter (ADR-0003). `depsFor` hands it one chain's RPC and
 * reported list; the API builds them from the registry and its environment.
 */
export function createStellarAdapter(depsFor: (chain: ChainConfig) => StellarDeps): EngineAdapter {
  return {
    family: "stellar",
    version: STELLAR_ADAPTER_VERSION,
    requestSchema: stellarRequestSchema,
    analyze: (input) => analyzeStellar(input, depsFor(input.chain)),
    x402Asset,
    async health(chain): Promise<ChainHealth> {
      const { rpc } = depsFor(chain);
      try {
        const got = await rpc.passphrase();
        if (got !== PASSPHRASES[chain.id]) {
          return {
            reachable: true,
            rightChain: false,
            simulation: "none",
            detail: "the RPC serves another Stellar network",
          };
        }
        await rpc.latestLedger();
        return { reachable: true, rightChain: true, simulation: chain.features.simulation };
      } catch (err) {
        return {
          reachable: false,
          rightChain: false,
          simulation: "none",
          detail: (err as Error).message,
        };
      }
    },
  };
}
