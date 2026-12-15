import type { ChainConfig, ChainHealth, EngineAdapter } from "@baret/core";
import { PASSPHRASES } from "./decode.js";
import { analyzeStellar, type StellarDeps } from "./pipeline.js";
import { stellarRequestSchema } from "./request.js";

export { decodeEnvelope, PASSPHRASES } from "./decode.js";
export { analyzeStellar, assetCaip19, type StellarDeps, stroops, units } from "./pipeline.js";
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

export const STELLAR_ADAPTER_VERSION = "0.2.0";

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
