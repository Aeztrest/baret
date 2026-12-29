import { z } from "zod";

/**
 * A signed verdict (ADR-0027, TB.7): Baret's signature over the request it judged, the
 * policy it applied and the verdict it gave. Whoever passes the answer on (a proxy, a
 * gateway, another agent) cannot change it, or give it to a different request, unnoticed.
 *
 * This module only says what is signed. The API signs (`node:crypto`), `@baret/guard`
 * verifies (WebCrypto): both hash with SHA-256 and use Ed25519, on every chain, because the
 * reader is a program. The form a contract reads comes with the contracts (TB.8).
 */

const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

/** An Ed25519 public key, 32 bytes in lower-case hex. */
export const attestationKeySchema = z.string().regex(/^[0-9a-f]{64}$/);

export const attestationSchema = z
  .object({
    version: z.literal(1),
    /** The public key that signed. Trust it only when it is one you already know. */
    key: attestationKeySchema,
    /** SHA-256 of `canonicalJson` of the request body as Baret received it. */
    request: sha256Hex,
    /** SHA-256 of `canonicalJson` of the policy that was applied. */
    policy: sha256Hex,
    /** SHA-256 of `canonicalJson` of the verdict without this field. */
    verdict: sha256Hex,
    /** Ed25519 over `attestationMessage`, hex. */
    signature: z.string().regex(/^[0-9a-f]{128}$/),
  })
  .strict();
export type Attestation = z.infer<typeof attestationSchema>;

/** The exact text that is signed (as UTF-8). The first line keeps it from being anything else. */
export function attestationMessage(
  a: Pick<Attestation, "version" | "request" | "policy" | "verdict">,
): string {
  return `baret-verdict-v${a.version}\n${a.request}\n${a.policy}\n${a.verdict}`;
}

/**
 * JSON with sorted keys and no spaces (RFC 8785), so both sides hash the same text whatever
 * order a proxy or a parser left the fields in. Fields that are `undefined` are left out,
 * as JSON does.
 */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const fields = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`);
    return `{${fields.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
