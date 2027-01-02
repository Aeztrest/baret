import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  analyzeRequestSchema,
  applyPolicyChanges,
  chainConfigSchema,
  createPolicy,
  FINDING_CODES,
  FINDING_SPECS,
  familyOf,
  findingCodeFromV1,
  fromBaseUnits,
  type GuardPolicy,
  type GuardPolicyV1,
  guardPolicySchema,
  migratePolicyV1,
  POLICY_FIELDS,
  POLICY_TEMPLATE_NAMES,
  POLICY_TEMPLATES,
  type PolicyChainContext,
  parseCaip10,
  parseCaip19,
  parseSignInMessage,
  type SignInMessage,
  signInFindings,
  toBaseUnits,
  toCaip10,
  V1_FINDING_CODE_MAP,
  verdictSchema,
} from "./index.js";

const MONAD_TESTNET = "eip155:10143";
const USDC_ADDRESS = "0x534b2f3A21130d7a60830c2Df862319e593943A3";
const USDC = { id: `${MONAD_TESTNET}/erc20:${USDC_ADDRESS}`, decimals: 6 };
const MON = { id: `${MONAD_TESTNET}/slip44:60`, decimals: 18 };
const CHAIN: PolicyChainContext = {
  paymentAssets: [USDC],
  native: { ...MON, floors: { strict: "0.5", balanced: "0.1" } },
};

describe("identifiers", () => {
  it("parses CAIP-10 and CAIP-19 on every family", () => {
    expect(parseCaip10("eip155:143:0xabc")).toEqual({ chain: "eip155:143", address: "0xabc" });
    expect(parseCaip10("stellar:pubnet:GABC")?.chain).toBe("stellar:pubnet");
    expect(parseCaip19("casper:casper-test/cep18:hash-01ab")).toEqual({
      chain: "casper:casper-test",
      assetNamespace: "cep18",
      assetReference: "hash-01ab",
    });
  });

  it("maps namespaces to families and refuses unknown ones", () => {
    expect(familyOf("eip155:10143")).toBe("evm");
    expect(familyOf("stellar:testnet")).toBe("stellar");
    expect(familyOf("casper:casper")).toBe("casper");
    expect(familyOf("solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp")).toBeNull();
    expect(familyOf("not-a-chain")).toBeNull();
  });

  it("refuses to build an invalid account id", () => {
    expect(() => toCaip10("eip155:1", "has space")).toThrow();
  });
});

describe("units", () => {
  it("converts whole units to base units and back", () => {
    expect(toBaseUnits("12.5", 6)).toBe("12500000");
    expect(toBaseUnits("0.1", 18)).toBe("100000000000000000");
    expect(toBaseUnits("0", 6)).toBe("0");
    expect(fromBaseUnits("12500000", 6)).toBe("12.5");
    expect(fromBaseUnits("5", 6)).toBe("0.000005");
    expect(fromBaseUnits("7", 0)).toBe("7");
  });

  it("refuses more decimals than the asset has", () => {
    expect(() => toBaseUnits("0.0000001", 6)).toThrow();
  });
});

describe("policy schema", () => {
  it("POLICY_FIELDS lists exactly the leaves of the schema", () => {
    const leaves: string[] = [];
    const walk = (schema: z.ZodType, path: string[]) => {
      if (schema instanceof z.ZodObject) {
        for (const [key, child] of Object.entries(schema.shape)) {
          walk(child as z.ZodType, [...path, key]);
        }
      } else if (path.length > 1) {
        leaves.push(path.join("."));
      }
    };
    walk(guardPolicySchema, []);
    expect([...leaves].sort()).toEqual([...POLICY_FIELDS].sort());
  });

  it("every template is a valid policy", () => {
    for (const name of POLICY_TEMPLATE_NAMES) {
      expect(() => guardPolicySchema.parse(POLICY_TEMPLATES[name])).not.toThrow();
      expect(() => guardPolicySchema.parse(createPolicy(name, CHAIN))).not.toThrow();
    }
  });

  it("createPolicy fills the chain's payment asset caps and native floor in base units", () => {
    const p = createPolicy("balanced", CHAIN);
    expect(p.core.x402.allowedAssets).toEqual([USDC.id]);
    expect(p.core.x402.caps).toEqual([
      {
        asset: USDC.id,
        perTx: "5000000",
        perHour: "25000000",
        perDay: "100000000",
        approveAbove: null,
        alertAtPercent: null,
      },
    ]);
    expect(p.core.minPostBalances).toEqual([{ asset: MON.id, min: "100000000000000000" }]);
    expect(createPolicy("permissive", CHAIN).core.minPostBalances).toEqual([]);
  });

  it("createPolicy returns a copy, never the template itself", () => {
    const p = createPolicy("strict", CHAIN);
    p.core.compliance.allowedCountries.push("TR");
    expect(POLICY_TEMPLATES.strict.core.compliance.allowedCountries).toEqual([]);
  });
});

describe("findings", () => {
  it("every rule names real policy fields", () => {
    for (const code of FINDING_CODES) {
      for (const field of FINDING_SPECS[code].rule.fields) {
        expect(POLICY_FIELDS, `${code} → ${field}`).toContain(field);
      }
    }
  });

  it("family-only codes are tied to family or core rules", () => {
    for (const code of FINDING_CODES) {
      const spec = FINDING_SPECS[code];
      if (spec.families === "all") continue;
      for (const field of spec.rule.fields) {
        const section = field.split(".")[0] ?? "";
        expect(["core", ...spec.families], `${code} → ${field}`).toContain(section);
      }
    }
  });

  it("maps v1 codes onto v2 codes", () => {
    for (const target of Object.values(V1_FINDING_CODE_MAP)) {
      expect(FINDING_CODES).toContain(target);
    }
    expect(findingCodeFromV1("ERC20_APPROVAL_UNLIMITED")).toBe("APPROVAL_UNLIMITED");
    expect(findingCodeFromV1("LOOKALIKE_ADDRESS")).toBe("LOOKALIKE_ADDRESS");
    expect(findingCodeFromV1("NOT_A_CODE")).toBeNull();
  });
});

/**
 * The Metropolis templates (@baret/guard 0.1.4, policy-templates.ts) as Metropolis's
 * createPolicy() returned them on Monad testnet: the testnet USDC as the only asset.
 */
const v1 = (over: Partial<GuardPolicyV1>): GuardPolicyV1 => ({
  requireSuccessfulSimulation: true,
  blockRiskyContracts: true,
  blockUnknownContractExposure: false,
  blockUnlimitedApprovals: true,
  blockSetApprovalForAll: true,
  blockPermit: true,
  blockSelfdestruct: true,
  blockDelegatecall: true,
  blockOwnershipTransfer: true,
  maxLossPercent: 50,
  minPostUsdcBalance: null,
  minPostNativeBalance: "0.1",
  blockKnownMalicious: true,
  minNansenTrustLevel: "new",
  requireComplianceCheck: false,
  allowedCountries: [],
  minComplianceTier: null,
  maxGas: 10_000_000,
  requireMemo: false,
  maxPerTxCap: "5",
  maxHourlyCap: "25",
  maxDailyCap: "100",
  allowedAssets: [USDC_ADDRESS],
  allowedMerchantOrigins: [],
  allowWarnings: true,
  ...over,
});
const V1_TEMPLATES = {
  strict: v1({
    blockUnknownContractExposure: true,
    maxLossPercent: 10,
    minPostNativeBalance: "0.5",
    minNansenTrustLevel: "established",
    maxGas: 2_000_000,
    requireMemo: true,
    maxPerTxCap: "1",
    maxHourlyCap: "5",
    maxDailyCap: "20",
    allowWarnings: false,
  }),
  balanced: v1({}),
  permissive: v1({
    blockRiskyContracts: false,
    blockUnlimitedApprovals: false,
    blockSetApprovalForAll: false,
    blockPermit: false,
    blockDelegatecall: false,
    blockOwnershipTransfer: false,
    maxLossPercent: null,
    minPostNativeBalance: null,
    maxGas: null,
    maxPerTxCap: "50",
    maxHourlyCap: "250",
    maxDailyCap: "1000",
  }),
} as const;

describe("migratePolicyV1", () => {
  const ctx = { chain: MONAD_TESTNET, native: MON, usdc: USDC };

  it.each(POLICY_TEMPLATE_NAMES)(
    "the Metropolis %s template becomes the v2 %s template (core and evm)",
    (name) => {
      const migrated = migratePolicyV1(V1_TEMPLATES[name], ctx);
      const expected = createPolicy(name, CHAIN);
      // v1 had no x402 mismatch rule: every migrated policy gets the fail-closed default,
      // stricter than the v2 Permissive template (ADR-0022).
      expect(migrated.core.x402.blockMismatch).toBe(true);
      expected.core.x402.blockMismatch = true;
      // v2's Strict is softer than v1's on purpose (ADR-0040); a migrated one keeps its rules.
      if (name === "strict") {
        expected.core.allowWarnings = false;
        expected.core.minReputationTrust = "known";
        expected.core.x402.requireMemo = true;
      }
      expect(migrated.core).toEqual(expected.core);
      expect(migrated.evm).toEqual(expected.evm);
      expect(() => guardPolicySchema.parse(migrated)).not.toThrow();
    },
  );

  it("without the chain's USDC, caps are dropped (payments blocked), never loosened", () => {
    const migrated = migratePolicyV1(V1_TEMPLATES.balanced, { ...ctx, usdc: null });
    expect(migrated.core.x402.caps).toEqual([]);
    expect(migrated.core.x402.allowedAssets).toEqual([USDC.id]);
  });

  it("rejects something that is not a v1 policy", () => {
    expect(() => migratePolicyV1({ version: 2 }, ctx)).toThrow();
  });
});

describe("analyze request", () => {
  const base = { chain: MONAD_TESTNET, request: { kind: "raw", raw: "0x01" } };

  it("accepts a request with a template or a policy", () => {
    expect(analyzeRequestSchema.safeParse({ ...base, policyTemplate: "strict" }).success).toBe(
      true,
    );
    expect(
      analyzeRequestSchema.safeParse({ ...base, policy: createPolicy("balanced", CHAIN) }).success,
    ).toBe(true);
  });

  it("refuses both a policy and a template, a missing request, or a bad chain id", () => {
    const policy = createPolicy("balanced", CHAIN);
    expect(
      analyzeRequestSchema.safeParse({ ...base, policy, policyTemplate: "strict" }).success,
    ).toBe(false);
    expect(analyzeRequestSchema.safeParse({ chain: MONAD_TESTNET }).success).toBe(false);
    expect(analyzeRequestSchema.safeParse({ ...base, chain: "10143" }).success).toBe(false);
  });
});

describe("policy changes (ADR-0040)", () => {
  const base = { chain: MONAD_TESTNET, request: { kind: "raw", raw: "0x01" } };
  const ok = (body: object) => analyzeRequestSchema.safeParse({ ...base, ...body }).success;

  it("changes only the rules it names, on a copy", () => {
    const from = createPolicy("strict", CHAIN);
    const to = applyPolicyChanges(from, { "core.maxLossPercent": 25, "evm.blockPermit": false });
    expect(to.core.maxLossPercent).toBe(25);
    expect(to.evm.blockPermit).toBe(false);
    expect({
      ...to,
      core: { ...to.core, maxLossPercent: 10 },
      evm: { ...to.evm, blockPermit: true },
    }).toEqual(from);
    expect(from.core.maxLossPercent).toBe(10);
  });

  it("every rule of the policy can be named", () => {
    const p = createPolicy("balanced", CHAIN);
    for (const field of POLICY_FIELDS) {
      const value = field
        .split(".")
        .reduce<unknown>((at, key) => (at as Record<string, unknown>)[key], p);
      expect(applyPolicyChanges(p, { [field]: value }), field).toEqual(p);
    }
  });

  it("refuses an unknown rule, a value the rule does not take, and a full policy beside it", () => {
    expect(ok({ policyTemplate: "strict", policyChanges: { "evm.maxGas": null } })).toBe(true);
    expect(ok({ policyChanges: { "evm.maxGas": 21000 } })).toBe(true);
    expect(ok({ policyChanges: { "core.nope": true } })).toBe(false);
    expect(ok({ policyChanges: { "core.maxLossPercent": 101 } })).toBe(false);
    expect(ok({ policyChanges: { "core.blockKnownMalicious": "off" } })).toBe(false);
    expect(ok({ policyChanges: { __proto__: null, "core.__proto__": {} } })).toBe(false);
    const policy = createPolicy("balanced", CHAIN);
    expect(ok({ policy, policyChanges: { "evm.maxGas": null } })).toBe(false);
  });
});

describe("Strict (ADR-0040)", () => {
  it("asks for nothing that no source can answer, and is never looser than Balanced", () => {
    const { strict, balanced } = POLICY_TEMPLATES;
    expect(strict.core).toMatchObject({
      allowWarnings: true,
      minReputationTrust: "new",
      blockKnownMalicious: true,
      blockUnknownContractExposure: true,
      maxLossPercent: 10,
    });
    expect(strict.core.x402.requireMemo).toBe(false);
    for (const field of POLICY_FIELDS) {
      const read = (p: GuardPolicy) =>
        field.split(".").reduce<unknown>((at, key) => (at as Record<string, unknown>)[key], p);
      if (read(balanced) === true && field !== "core.allowWarnings") {
        expect(read(strict), field).toBe(true);
      }
    }
  });
});

describe("verdict", () => {
  const verdict = {
    decision: "blocked",
    findings: [
      { code: "APPROVAL_UNLIMITED", severity: "high", values: {}, blocking: true },
    ] as const,
    firedRules: [],
    suggestions: [],
    confidence: "high",
    estimatedChanges: [],
    allowances: [],
    sources: [{ name: "reputation-registry", status: "ok" }],
    chain: MONAD_TESTNET,
    pinnedAt: { kind: "block", value: "123" },
    expiresAt: 1_800_000_000,
    meta: {
      requestId: "r1",
      engineVersion: "0.2.0",
      adapterVersion: "0.2.0",
      simulation: "trace",
      analyzedAt: "2026-11-07T00:00:00Z",
    },
  };

  it("accepts a consistent verdict", () => {
    expect(verdictSchema.safeParse(verdict).success).toBe(true);
  });

  it("refuses a decision that contradicts its findings", () => {
    expect(verdictSchema.safeParse({ ...verdict, decision: "safe" }).success).toBe(false);
    expect(verdictSchema.safeParse({ ...verdict, decision: "caution" }).success).toBe(false);
    expect(verdictSchema.safeParse({ ...verdict, decision: "blocked", findings: [] }).success).toBe(
      false,
    );
  });
});

describe("chain config", () => {
  const monad = {
    id: MONAD_TESTNET,
    family: "evm",
    name: "Monad testnet",
    network: "testnet",
    envSlug: "MONAD_TESTNET",
    nativeAsset: { id: MON.id, symbol: "MON", decimals: 18 },
    usdc: { id: USDC.id, symbol: "USDC", decimals: 6 },
    explorer: {
      tx: "https://testnet.monadexplorer.com/tx/{hash}",
      address: "https://testnet.monadexplorer.com/address/{address}",
    },
    features: { simulation: "trace", x402: true, spendLimit: "vault", audit: true, rpcBatch: true },
    policyFloors: { strict: "0.5", balanced: "0.1" },
    faucetUrl: "https://faucet.monad.xyz",
  };

  it("accepts a valid entry and refuses a family that contradicts the namespace", () => {
    expect(chainConfigSchema.safeParse(monad).success).toBe(true);
    expect(chainConfigSchema.safeParse({ ...monad, family: "stellar" }).success).toBe(false);
  });
});

describe("x402 merchant pins", () => {
  it("parses a policy saved before the field existed, with no pins", () => {
    const p = createPolicy("balanced", CHAIN);
    const { merchants: _, ...old } = p.core.x402;
    const parsed = guardPolicySchema.parse({ ...p, core: { ...p.core, x402: old } });
    expect(parsed.core.x402.merchants).toEqual([]);
  });

  it("rejects a payee that is not a CAIP-10 account", () => {
    const p = createPolicy("balanced", CHAIN);
    p.core.x402.merchants = [{ origin: "https://a.example", payTo: ["0xabc"], maxPrice: [] }];
    expect(guardPolicySchema.safeParse(p).success).toBe(false);
  });
});

describe("sign-in messages (TB.4)", () => {
  const msg = (head: string) =>
    `${head} wants you to sign in with your Ethereum account:\n0xAbC0000000000000000000000000000000000001\n\nURI: https://App.Example:8443/x\nVersion: 1`;

  it("reads the domain with its port and scheme, and the URI's authority", () => {
    expect(parseSignInMessage(msg("https://App.Example:8443"))).toEqual({
      domain: "app.example:8443",
      address: "0xAbC0000000000000000000000000000000000001",
      uriHost: "app.example:8443",
    });
    expect(parseSignInMessage("Hello, sign in later")).toBeNull();
  });

  it("matches the site by authority, port included", () => {
    const m = parseSignInMessage(msg("app.example:8443")) as SignInMessage;
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    const signer = "0xabc0000000000000000000000000000000000001";
    expect(signInFindings(m, signer, "https://app.example:8443/pay", same)).toEqual([]);
    expect(signInFindings(m, signer, "https://app.example/pay", same).map((f) => f.code)).toEqual([
      "SIGN_IN_DOMAIN_MISMATCH",
    ]);
  });
});
