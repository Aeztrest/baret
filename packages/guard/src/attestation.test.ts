import { attestationMessage, canonicalJson, type Verdict } from "@baret/core";
import { describe, expect, it } from "vitest";
import { attestationProblem, policyHash } from "./attestation.js";
import { TransactionGuard, VerdictNotSignedError } from "./guard.js";

// RFC 8032, section 7.1, test 1.
const SEED = "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60"; // secret-scan: allow RFC 8032 public test vector
const PUBLIC = "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a";
const OTHER = "0".repeat(64);

const bytes = (hex: string) =>
  Uint8Array.from(hex.match(/../g) ?? [], (b) => Number.parseInt(b, 16));

/** Signs as the API does (apps/api/src/attest.ts); the vector below ties the two together. */
async function attest(request: unknown, policy: unknown, verdict: object) {
  const key = await crypto.subtle.importKey(
    "pkcs8",
    bytes(`302e020100300506032b657004220420${SEED}`),
    "Ed25519",
    false,
    ["sign"],
  );
  const signed = {
    version: 1 as const,
    request: await policyHash(request),
    policy: await policyHash(policy),
    verdict: await policyHash(verdict),
  };
  const sig = await crypto.subtle.sign(
    "Ed25519",
    key,
    new TextEncoder().encode(attestationMessage(signed)),
  );
  const signature = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return { ...signed, key: PUBLIC, signature };
}

const request = {
  chain: "eip155:10143",
  request: { kind: "call", tx: { to: "0xb2", from: "0xa1", note: "ç 💸" } },
  policyTemplate: "balanced" as const,
};
const safe: Verdict = {
  decision: "safe",
  findings: [],
  firedRules: [],
  suggestions: [],
  confidence: "high",
  estimatedChanges: [],
  allowances: [],
  sources: [{ name: "rpc", status: "ok" }],
  chain: "eip155:10143",
  pinnedAt: { kind: "block", value: "1" },
  expiresAt: 1_800_000_030,
  meta: {
    requestId: "r",
    engineVersion: "0.2.0",
    adapterVersion: "0.2.0",
    simulation: "trace",
    analyzedAt: "2027-01-15T08:00:00.000Z",
  },
};
const blocked: Verdict = {
  ...safe,
  decision: "blocked",
  findings: [
    {
      code: "KNOWN_MALICIOUS_ADDRESS",
      severity: "critical",
      values: { address: "0xb2" },
      blocking: true,
    },
  ],
};

interface Proxy {
  verdict?: Verdict;
  keys?: string[];
  apiKey?: string;
  /** Changes the request on its way to Baret. */
  up?: (body: Record<string, unknown>) => void;
  /** Changes the answer on its way back. */
  down?: (answer: Verdict) => void;
}

/** A guard whose requests reach a signing Baret through a proxy that may change what passes. */
function through({ verdict = safe, keys = [PUBLIC], apiKey, up, down }: Proxy = {}) {
  return new TransactionGuard({
    baseUrl: "https://baret.test",
    attestationKeys: keys,
    ...(apiKey ? { apiKey } : {}),
    fetch: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      up?.(body);
      const answer = structuredClone(verdict);
      if (body.attest === true && verdict.decision !== "blocked") {
        answer.attestation = await attest(body, {}, verdict);
      }
      down?.(answer);
      return Response.json(answer);
    },
  }).evaluate(request);
}

async function problemOf(run: Promise<unknown>) {
  const err = await run.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(VerdictNotSignedError);
  return (err as VerdictNotSignedError).problem;
}

describe("signed verdicts (TB.7)", () => {
  it("accepts the vector the API's signer makes", async () => {
    const answer = {
      decision: "safe",
      n: [1, 0.5, null, true],
      attestation: {
        version: 1,
        key: PUBLIC,
        request: await policyHash({ b: 1, a: "ç 💸" }),
        policy: await policyHash({ version: 2 }),
        verdict: await policyHash({ n: [1, 0.5, null, true], decision: "safe" }),
        // The same literal is in apps/api/src/attest.test.ts.
        signature:
          "55438f3d7941d7c2cd0a08f7b83ebb3120a51a932b79b3278f20d8c28f63cf4a393c5fcf513a485c91668d6fa6637b600bac284eb4ae62c7237104c09237ce0b",
      },
    };
    expect(await attestationProblem({ a: "ç 💸", b: 1 }, answer, [PUBLIC])).toBeNull();
  });

  it("writes canonical JSON", () => {
    expect(canonicalJson({ b: [{ d: 1, c: undefined }], a: "\n" })).toBe(
      '{"a":"\\n","b":[{"d":1}]}',
    );
  });

  it("returns a verdict signed for exactly this request", async () => {
    expect((await through()).attestation?.key).toBe(PUBLIC);
  });

  it("does not ask for a signature without keys to check it against", async () => {
    let sent: unknown;
    await new TransactionGuard({
      baseUrl: "https://baret.test",
      fetch: async (_url, init) => {
        sent = JSON.parse(String(init?.body));
        return Response.json(safe);
      },
    }).evaluate(request);
    expect(sent).toEqual(request);
  });

  it("does not depend on the order of the fields", async () => {
    const answer = { ...safe, attestation: await attest(request, {}, safe) };
    const reversed = (o: object) => Object.fromEntries(Object.entries(o).reverse());
    expect(await attestationProblem(reversed(request), reversed(answer), [PUBLIC])).toBeNull();
  });

  it("catches a request changed on the way", async () => {
    const up = (b: Record<string, unknown>) => {
      b.policyTemplate = "permissive";
    };
    expect(await problemOf(through({ up }))).toBe("request");
  });

  it("catches an answer changed on the way", async () => {
    const later = (a: Verdict) => {
      a.expiresAt += 3600;
    };
    const forged = (a: Verdict) => {
      if (a.attestation) a.attestation.verdict = "0".repeat(64);
    };
    const stripped = (a: Verdict) => {
      delete a.attestation;
    };
    expect(await problemOf(through({ down: later }))).toBe("verdict");
    expect(await problemOf(through({ down: forged }))).toBe("signature");
    expect(await problemOf(through({ down: stripped }))).toBe("missing");
  });

  it("returns a blocked verdict unsigned, and catches one turned into safe", async () => {
    expect((await through({ verdict: blocked })).decision).toBe("blocked");
    const whitewash = (a: Verdict) => {
      a.decision = "safe";
      a.findings = [];
    };
    expect(await problemOf(through({ verdict: blocked, down: whitewash }))).toBe("missing");
  });

  it("trusts only the caller's keys, two during a rotation", async () => {
    expect(await problemOf(through({ keys: [OTHER] }))).toBe("unknown_key");
    expect(await problemOf(through({ keys: [] }))).toBe("unknown_key");
    await through({ keys: [OTHER, PUBLIC.toUpperCase()] });
  });

  it("refuses a policy bound to a key the caller never sent", async () => {
    const verdict: Verdict = {
      ...safe,
      sources: [...safe.sources, { name: "key-policy", status: "ok" }],
    };
    expect(await problemOf(through({ verdict }))).toBe("policy");
    await through({ verdict, apiKey: "bk_mine" });
  });
});
