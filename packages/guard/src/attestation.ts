import { attestationMessage, attestationSchema, canonicalJson } from "@baret/core";

/** Why an answer is not taken for a verdict Baret signed. */
export type AttestationProblem =
  /** There is no attestation, or not one this version reads. */
  | "missing"
  /** It is signed by a key the caller does not know. */
  | "unknown_key"
  /** It is for another request: the one sent was changed on the way, or the answer reused. */
  | "request"
  /** It was judged under a policy bound to an API key, and the caller sent no key. */
  | "policy"
  /** The verdict is not the one that was signed. */
  | "verdict"
  | "signature";

/**
 * Checks that `answer`, the JSON body `/v1/analyze` gave for `request` (the body that was
 * sent), was signed by one of `keys` (Ed25519 public keys, hex): null when it was, else why
 * not. Only an answer that would allow signing carries a signature, so ask this of `safe`
 * and `caution`, never of `blocked`.
 *
 * It does not check the expiry (`verdictRefusal` does). Uses WebCrypto's Ed25519 (Node 20+,
 * current browsers); throws where the platform has none.
 */
export async function attestationProblem(
  request: unknown,
  answer: unknown,
  keys: readonly string[],
): Promise<AttestationProblem | null> {
  if (typeof answer !== "object" || answer === null) return "missing";
  const { attestation, ...verdict } = answer as Record<string, unknown>;
  const parsed = attestationSchema.safeParse(attestation);
  if (!parsed.success) return "missing";
  const a = parsed.data;
  if (!keys.some((k) => k.toLowerCase() === a.key)) return "unknown_key";
  const key = await crypto.subtle.importKey("raw", bytes(a.key), "Ed25519", false, ["verify"]);
  const message = new TextEncoder().encode(attestationMessage(a));
  if (!(await crypto.subtle.verify("Ed25519", key, bytes(a.signature), message))) {
    return "signature";
  }
  if ((await sha256(request)) !== a.request) return "request";
  if ((await sha256(verdict)) !== a.verdict) return "verdict";
  return null;
}

/** The hash an attestation gives for a policy: compare it with `attestation.policy`. */
export function policyHash(policy: unknown): Promise<string> {
  return sha256(policy);
}

async function sha256(value: unknown): Promise<string> {
  const text = new TextEncoder().encode(canonicalJson(value));
  const digest = await crypto.subtle.digest("SHA-256", text);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function bytes(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return out;
}
