import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { type Attestation, attestationMessage, canonicalJson, type Verdict } from "@baret/core";

/**
 * Signs verdicts (ADR-0027, TB.7). The key is a 32-byte Ed25519 seed in
 * BARET_ATTESTATION_KEY, which Render generates and keeps; it never leaves this module.
 */
export interface VerdictSigner {
  /** Hex; served at /.well-known/baret-keys.json. */
  publicKey: string;
  attest(request: unknown, policy: unknown, verdict: Verdict): Attestation;
}

/** The DER header of a PKCS#8 Ed25519 private key; the seed follows it (RFC 8410). */
const PKCS8_ED25519 = Buffer.from("302e020100300506032b657004220420", "hex");

/** The 32 bytes of a key given as hex or base64 (Render generates base64); null: neither. */
export function parseSeed(value: string): Buffer | null {
  if (/^[0-9a-fA-F]{64}$/.test(value)) return Buffer.from(value, "hex");
  if (/^[A-Za-z0-9+/]{43}=$/.test(value)) return Buffer.from(value, "base64");
  return null;
}

export function verdictSigner(seed: Buffer): VerdictSigner {
  const key = createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519, seed]),
    format: "der",
    type: "pkcs8",
  });
  const publicKey = createPublicKey(key)
    .export({ format: "der", type: "spki" })
    .subarray(-32)
    .toString("hex");
  const hash = (value: unknown) => createHash("sha256").update(canonicalJson(value)).digest("hex");
  return {
    publicKey,
    attest(request, policy, { attestation: _none, ...verdict }) {
      const signed = {
        version: 1 as const,
        request: hash(request),
        policy: hash(policy),
        verdict: hash(verdict),
      };
      const signature = sign(null, Buffer.from(attestationMessage(signed)), key).toString("hex");
      return { ...signed, key: publicKey, signature };
    },
  };
}
