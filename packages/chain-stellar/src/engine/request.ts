import { z } from "zod";

/**
 * The Stellar payload inside a /v1/analyze `request` (docs/chains/stellar.md §1):
 *
 *   { kind: "transaction", xdr }   a base64 TransactionEnvelope, signed or unsigned;
 *                                  a fee bump is unwrapped to the transaction it pays for.
 *
 * A SEP-10 sign-in challenge is such an envelope too; it is read as a sign-in (sign-in.ts).
 *
 * The network comes from the request's `chain` (`stellar:testnet`, `stellar:pubnet`), never
 * from the envelope: the same bytes decode under either passphrase.
 */
export const stellarRequestSchema = z
  .object({
    kind: z.literal("transaction"),
    xdr: z
      .string()
      .min(1)
      .max(200_000)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/, "must be base64 XDR"),
  })
  .strict();

export type StellarRequest = z.infer<typeof stellarRequestSchema>;
