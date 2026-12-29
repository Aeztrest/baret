import { getChain, policyContext } from "@baret/chains";
import { type ChainConfig, createPolicy } from "@baret/core";
import { describe, expect, it } from "vitest";
import { createNearAdapter, type NearAccountState, type NearRpc } from "./index.js";

/** NEP-413 messages (TB.4a): who the signature is for, and whether that is who asks. */

const chain = getChain("near:testnet") as ChainConfig;
const state = (hasCode: boolean): NearAccountState => ({
  amount: 1n,
  locked: 0n,
  hasCode,
  storageUsage: 500n,
  codeHash: "x",
});
const rpc = {
  pin: async () => ({ height: 7n, hash: "h" }),
  viewAccount: async (id: string) =>
    id === "intents.near" ? state(true) : id === "app.testnet" ? state(false) : null,
} as unknown as NearRpc;

const adapter = createNearAdapter(() => ({
  rpc,
  knownContracts: [],
  flagged: new Map(),
  mpcContracts: [],
}));

async function codes(over: Record<string, unknown>, origin: string | null = "https://app.com") {
  const r = await adapter.analyze({
    chain,
    request: adapter.requestSchema.parse({
      kind: "message",
      message: {
        signer: "alice.testnet",
        message: "Sign in",
        recipient: "app.com",
        nonce: `${"A".repeat(43)}=`,
        ...over,
      },
    }),
    account: null,
    policy: createPolicy("balanced", policyContext(chain)),
    payment: null,
    origin,
    now: 1_800_000_000,
  });
  return r.drafts.map((d) => d.code);
}

describe("NEP-413 messages (TB.4a)", () => {
  it("clears a sign-in for the site that asks", async () => {
    expect(await codes({})).toEqual([]);
    expect(await codes({ recipient: "https://App.com/login", callbackUrl: "app.com/cb" })).toEqual(
      [],
    );
  });

  it("blocks a sign-in for another site, or one sent to another site", async () => {
    expect(await codes({ recipient: "bank.com" })).toEqual(["SIGN_IN_DOMAIN_MISMATCH"]);
    expect(await codes({ callbackUrl: "https://evil.example/cb" })).toEqual([
      "SIGN_IN_DOMAIN_MISMATCH",
    ]);
    expect(await codes({ recipient: "app.testnet", callbackUrl: "https://evil.example" })).toEqual([
      "SIGNATURE_UNRECOGNISED",
      "SIGN_IN_DOMAIN_MISMATCH",
    ]);
  });

  it("warns when the site that asks is not known", async () => {
    expect(await codes({}, null)).toEqual(["SIGN_IN_ORIGIN_UNKNOWN"]);
  });

  it("blocks a message a contract can act on: a NEAR Intents transfer", async () => {
    const message = JSON.stringify({
      signer_id: "alice.testnet",
      intents: [{ intent: "transfer" }],
    });
    expect(await codes({ recipient: "intents.near", message })).toEqual([
      "SIGNATURE_NOT_UNDERSTOOD",
    ]);
    // Whoever it says it is for.
    expect(await codes({ message })).toEqual(["SIGNATURE_NOT_UNDERSTOOD"]);
    expect(await codes({ recipient: "intents.near", message: "{}" })).toEqual([
      "SIGNATURE_NOT_UNDERSTOOD",
    ]);
  });

  it("warns when the recipient is an account or a plain name", async () => {
    expect(await codes({ recipient: "app.testnet" })).toEqual(["SIGNATURE_UNRECOGNISED"]);
    expect(await codes({ recipient: "intents.near" })).toEqual(["SIGNATURE_UNRECOGNISED"]);
    expect(await codes({ recipient: "My App" })).toEqual(["SIGNATURE_UNRECOGNISED"]);
  });

  it("refuses a nonce that is not 32 bytes", async () => {
    await expect(codes({ nonce: "AAAA" })).rejects.toThrow();
  });
});
