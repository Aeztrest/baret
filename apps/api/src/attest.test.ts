import { createHash } from "node:crypto";
import { getChain, policyContext } from "@baret/chains";
import {
  type AdapterResult,
  type ChainConfig,
  canonicalJson,
  createPolicy,
  type EngineAdapter,
  type Verdict,
} from "@baret/core";
import { createEngine } from "@baret/engine";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildApp } from "./app.js";
import { parseSeed, verdictSigner } from "./attest.js";
import { loadConfig } from "./config.js";

/** TB.7: signing. What a client does with it: packages/guard/src/attestation.test.ts. */
const CHAIN = getChain("eip155:10143") as ChainConfig;
// RFC 8032, section 7.1, test 1.
const SEED = "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60"; // secret-scan: allow RFC 8032 public test vector
const PUBLIC = "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a";

const request = {
  chain: CHAIN.id,
  request: { kind: "call", tx: { to: "0xb2", from: "0xa1", note: "ç 💸" } },
  policyTemplate: "balanced" as const,
};

let app: FastifyInstance | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});

async function start(drafts: AdapterResult["drafts"] = [], signed = true) {
  const adapter: EngineAdapter = {
    family: "evm",
    version: "test",
    requestSchema: z.unknown(),
    analyze: async () => ({
      drafts,
      estimatedChanges: [],
      allowances: [],
      sources: [{ name: "rpc", status: "ok" }],
      pinnedAt: { kind: "block", value: "1" },
      simulation: "trace",
      confidence: "high",
    }),
    health: async () => ({ reachable: true, rightChain: true, simulation: "trace" }),
  };
  app = await buildApp({
    config: {
      logLevel: "silent",
      apiKeys: ["owner-key"],
      corsOrigins: [],
      rateLimitPerMinute: 1000,
      proxyTrust: { directHops: null, edgeHops: null, edgeSecret: null },
    },
    signer: signed ? verdictSigner(parseSeed(SEED) as Buffer) : null,
    engine: createEngine({
      adapters: { evm: adapter },
      chains: [CHAIN],
      verdictTtlSeconds: 30,
      now: () => 1_800_000_000,
    }),
    health: adapter.health,
  });
  return app;
}

const ask = (api: FastifyInstance, attest?: boolean) =>
  api.inject({
    method: "POST",
    url: "/v1/analyze",
    headers: { "x-api-key": "owner-key" },
    payload: { ...request, attest },
  });

const sha256 = (value: unknown) => createHash("sha256").update(canonicalJson(value)).digest("hex");

const MALICIOUS = { code: "KNOWN_MALICIOUS_ADDRESS" as const, values: { address: "0xb2" } };

describe("signed verdicts (TB.7)", () => {
  it("derives the public key RFC 8032 gives, from hex or base64", () => {
    const hex = parseSeed(SEED) as Buffer;
    expect(verdictSigner(hex).publicKey).toBe(PUBLIC);
    expect(parseSeed(hex.toString("base64"))).toEqual(hex);
    expect(parseSeed("short")).toBeNull();
    expect(() => loadConfig({ BARET_ATTESTATION_KEY: "short" })).toThrow(/BARET_ATTESTATION_KEY/);
    expect(loadConfig({ BARET_ATTESTATION_KEY: SEED }).attestationSeed).toEqual(hex);
    expect(loadConfig({}).attestationSeed).toBeNull();
  });

  it("makes the vector @baret/guard accepts", () => {
    const verdict = { decision: "safe", n: [1, 0.5, null, true] } as unknown as Verdict;
    const a = verdictSigner(parseSeed(SEED) as Buffer).attest(
      { a: "ç 💸", b: 1 },
      { version: 2 },
      verdict,
    );
    // The same literal is in packages/guard/src/attestation.test.ts.
    expect(a.signature).toBe(
      "55438f3d7941d7c2cd0a08f7b83ebb3120a51a932b79b3278f20d8c28f63cf4a393c5fcf513a485c91668d6fa6637b600bac284eb4ae62c7237104c09237ce0b",
    );
  });

  it("signs the request as received, the policy applied and the verdict as sent", async () => {
    const { attestation, ...verdict } = (await ask(await start(), true)).json();
    expect(attestation).toMatchObject({
      version: 1,
      key: PUBLIC,
      request: sha256({ ...request, attest: true }),
      policy: sha256(createPolicy("balanced", policyContext(CHAIN))),
      verdict: sha256(verdict),
    });
    expect(verdict.decision).toBe("safe");
  });

  it("never signs a blocked verdict", async () => {
    const v = (await ask(await start([MALICIOUS]), true)).json();
    expect(v.decision).toBe("blocked");
    expect(v.attestation).toBeUndefined();
  });

  it("signs only when asked, and says so when it cannot", async () => {
    const signing = await start();
    expect((await ask(signing)).json().attestation).toBeUndefined();
    // Public: no API key needed to read it.
    const keys = await signing.inject({ url: "/.well-known/baret-keys.json" });
    expect(keys.json()).toEqual({ keys: [{ alg: "Ed25519", publicKey: PUBLIC }] });
    await signing.close();
    const silent = await start([], false);
    expect((await ask(silent)).statusCode).toBe(200);
    const refused = await ask(silent, true);
    expect(refused.statusCode).toBe(503);
    expect(refused.json().error.code).toBe("attestation_unavailable");
    expect((await silent.inject({ url: "/.well-known/baret-keys.json" })).json()).toEqual({
      keys: [],
    });
  });
});
