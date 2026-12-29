import { z } from "zod";
import { caip2Schema, caip19Schema, FAMILIES, familyOf } from "./ids.js";
import { decimalAmountSchema } from "./units.js";

/**
 * The shape of one chain's registry entry. The data lives in @baret/chains
 * (packages/chains/chains/*.json); the schema lives here so adapters can type against it.
 * docs/architecture/chain-adapters.md §4.
 */

const assetInfoSchema = z
  .object({
    id: caip19Schema,
    symbol: z.string().min(1),
    decimals: z.number().int().nonnegative(),
  })
  .strict();

export const chainConfigSchema = z
  .object({
    id: caip2Schema,
    family: z.enum(FAMILIES),
    name: z.string().min(1),
    network: z.enum(["mainnet", "testnet"]),
    /** Prefix of this chain's env variables: CHAIN_<envSlug>_RPC_URL, … */
    envSlug: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
    nativeAsset: assetInfoSchema,
    /**
     * The native balance is also an ERC-20 (Arc: gas is paid in USDC). `nativeAsset` is then
     * that ERC-20, id and decimals; `rawDecimals` counts a transaction's value, a fee and
     * the node's native balance; `transferEmitter` is the system address that logs every
     * move of the balance in raw units, beside the token's own log for the same move.
     */
    nativeErc20: z
      .object({ rawDecimals: z.number().int().positive(), transferEmitter: z.string().min(1) })
      .strict()
      .optional(),
    /** The canonical USDC, when the chain has one; it is the default x402 payment asset. */
    usdc: assetInfoSchema.nullable(),
    /**
     * The canonical wrapped native token (wNEAR, WETH), when the chain has one. Swaps and
     * intents deposit it, so the engine treats its contract as known.
     */
    wrappedNative: assetInfoSchema.optional(),
    /**
     * Third-party contracts most users of the chain call (Permit2, a DEX router), each
     * with where its address comes from and when its code was seen on chain. The engine
     * treats them as known: calling one is not an unknown-contract exposure. What the call
     * does (an approval, a transfer) is still checked.
     */
    wellKnown: z
      .array(
        z
          .object({
            name: z.string().min(1),
            address: z.string().min(1),
            source: z.string().min(1),
            checkedOnChain: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            /** What the engine relies on the contract for, when it relies on more than it being known. */
            role: z
              .enum([
                "permit2",
                "x402-exact-permit2-proxy",
                "x402-upto-permit2-proxy",
                "x402-upto-eip3009-proxy",
              ])
              .optional(),
          })
          .strict(),
      )
      .optional(),
    /**
     * Average time between blocks, measured on chain. The EVM adapter turns its payment
     * history window (hours) into blocks with it; a chain without one gets a fixed range.
     */
    blockTimeMs: z.number().int().positive().optional(),
    explorer: z
      .object({
        /** URL templates with {hash} / {address}. */
        tx: z.string().includes("{hash}"),
        address: z.string().includes("{address}"),
      })
      .strict(),
    features: z
      .object({
        simulation: z.enum(["trace", "preflight", "speculative", "none"]),
        x402: z.boolean(),
        spendLimit: z.enum(["vault", "policy-signer"]).nullable(),
        audit: z.boolean(),
        /** Some RPCs reject debug_traceCall inside a JSON-RPC batch (Baret-GOAT lesson). */
        rpcBatch: z.boolean(),
      })
      .strict(),
    /** Native balance each template keeps, in whole units (0.1 MON is not 0.1 XLM). */
    policyFloors: z
      .object({ strict: decimalAmountSchema.nullable(), balanced: decimalAmountSchema.nullable() })
      .strict(),
    faucetUrl: z.url().nullable(),
    /**
     * A keyless public RPC that answers browsers (CORS), for read-only pages such as the
     * NEAR demo panel. The API never uses it: its RPC comes from CHAIN_<envSlug>_RPC_URL.
     */
    publicRpcUrl: z.url().optional(),
  })
  .strict()
  .refine((c) => familyOf(c.id) === c.family, {
    message: "family must match the CAIP-2 namespace",
    path: ["family"],
  });

export type ChainConfig = z.infer<typeof chainConfigSchema>;
