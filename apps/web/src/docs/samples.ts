import { API_BASE } from "@baret/content";
import { analyzeBody, SCENARIOS } from "../check/payment.js";

/**
 * The code samples of / and /docs (TF.2, TF.5). Code, not copy, so they live here and not in
 * @baret/content. The request is the landing's "Swapped payee" payment, built by the same
 * function the live check uses. The answer is what staging said to it on 2026-12-27, trimmed
 * for length, not edited. samples.test.ts holds both to the API's shapes.
 */
/** Indented JSON with each { name, type } pair on one line, so the sample stays readable. */
const json = (value: unknown) =>
  JSON.stringify(value, null, 2).replace(
    /\{\s+("name": "\w+",)\s+("type": "\w+")\s+\}/g,
    "{ $1 $2 }",
  );

export const sampleRequest = `curl -X POST ${API_BASE}/v1/analyze \\
  -H "content-type: application/json" \\
  -H "x-api-key: $BARET_API_KEY" \\
  -d '${json(analyzeBody(SCENARIOS.payee))}'`;

/** The call where it belongs: after the payment is built, before it is signed. */
export const sampleTs = `// Right before your agent signs an x402 payment
const res = await fetch("${API_BASE}/v1/analyze", {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-api-key": process.env.BARET_API_KEY,
  },
  body: JSON.stringify({
    chain: "eip155:8453",
    request: {
      kind: "typed-data",
      typedData: { signer, ...typedData }, // what would be signed
    },
    payment: {
      origin: "https://api.example.com",
      requirements, // what the 402 asked for
      spendHistory,
    },
    policyTemplate: "balanced",
  }),
});

// No answer is a no
const verdict = res.ok ? await res.json() : { decision: "blocked" };

if (verdict.decision !== "safe") {
  throw new Error(verdict.findings?.[0]?.code ?? "CHECK_FAILED");
}
const signature = await wallet.signTypedData(typedData);`;

/** A threat feed read: two classes, medium confidence and up, as CSV. */
export const sampleThreatsRequest = `curl "${API_BASE}/v1/threats?class=allowance-phishing,drainer&minConfidence=medium&format=csv" \\
  -H "x-api-key: $BARET_API_KEY"`;

export const sampleAnswer = `{
  "decision": "blocked",
  "findings": [
    {
      "code": "X402_DESTINATION_MISMATCH",
      "severity": "high",
      "values": {
        "expected": "0x21a31Ee1afC51d94C2eFcCAa2092aD1028285549",
        "actual": "0xDFd5293D8e347dFe59E90eFd55b2956a1343963d"
      },
      "blocking": true
    }
  ],
  "firedRules": [
    {
      "rule": "core.x402.blockMismatch",
      "code": "X402_DESTINATION_MISMATCH",
      "limit": null,
      "actual": "0xDFd5293D8e347dFe59E90eFd55b2956a1343963d"
    }
  ],
  "confidence": "medium",
  "chain": "eip155:8453",
  "pinnedAt": { "kind": "block", "value": "75942801" },
  "expiresAt": 1798378965
}`;

/**
 * One ordinary transaction per chain family for /integrations: the benchmark's own cases
 * (apps/api/benchmark/cases.json), which samples.test.ts compares. All three came back safe
 * from the live API on 2026-12-29.
 */
export const post = (body: object) => `curl -X POST ${API_BASE}/v1/analyze \\
  -H "content-type: application/json" \\
  -H "x-api-key: $BARET_API_KEY" \\
  -d '${json(body)}'`;

export const sampleEvm = post({
  chain: "eip155:1",
  request: {
    kind: "call",
    tx: {
      from: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
      to: "0x28C6c06298d514Db089934071355E5743bf21d60",
      data: "0x",
      value: "50000000000000000",
    },
  },
  policyTemplate: "balanced",
});

export const sampleStellar = post({
  chain: "stellar:pubnet",
  request: {
    kind: "transaction",
    xdr: "AAAAAgAAAADzhKM+w35OSmrbXHsE4qb6vHagpOuB310uTYTqAM1nagAAA+gAAAAAAAAAAgAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAQAAAADzmPqBV2dk9Bct/8bzmorIAhI4pJ/0nZcB6AYYhsyFvAAAAAAAAAAAAJiWgAAAAAAAAAAA",
  },
  policyTemplate: "balanced",
});

export const sampleNear = post({
  chain: "near:mainnet",
  request: {
    kind: "transaction",
    tx: {
      signerId: "aurora",
      receiverId: "wrap.near",
      actions: [
        {
          type: "FunctionCall",
          methodName: "near_deposit",
          args: {},
          gas: "10000000000000",
          deposit: "1000000000000000000000000",
        },
      ],
    },
  },
  policyTemplate: "balanced",
});
