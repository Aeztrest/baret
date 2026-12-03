import { API_BASE } from "@baret/content";

/**
 * The /docs samples (T2.4). Code, not copy, so they live here and not in @baret/content.
 * The answer is real: staging answered it on 2026-12-01 for a NEAR testnet payment to an
 * account on Baret's shared blocklist. Trimmed for length, not edited. samples.test.ts holds
 * it to the verdict's shape and the registered finding codes.
 */
export const sampleRequest = `curl -X POST ${API_BASE}/v1/analyze \\
  -H "content-type: application/json" \\
  -H "x-api-key: $BARET_API_KEY" \\
  -d '{
    "chain": "near:testnet",
    "request": {
      "kind": "transaction",
      "tx": {
        "signerId": "baret-agent.aeztrest-baret.testnet",
        "receiverId": "drain-it-all.testnet",
        "actions": [{ "type": "Transfer", "deposit": "100000000000000000000000" }]
      }
    },
    "policyTemplate": "balanced"
  }'`;

/** A threat feed read: two classes, medium confidence and up, as CSV. */
export const sampleThreatsRequest = `curl "${API_BASE}/v1/threats?class=allowance-phishing,drainer&minConfidence=medium&format=csv" \\
  -H "x-api-key: $BARET_API_KEY"`;

export const sampleAnswer = `{
  "decision": "blocked",
  "findings": [
    {
      "code": "KNOWN_MALICIOUS_ADDRESS",
      "severity": "critical",
      "values": { "address": "drain-it-all.testnet" },
      "blocking": true
    },
    {
      "code": "REPUTATION_FRESH_ACCOUNT",
      "severity": "medium",
      "values": { "address": "drain-it-all.testnet" },
      "blocking": false
    }
  ],
  "firedRules": [
    { "rule": "core.blockKnownMalicious", "code": "KNOWN_MALICIOUS_ADDRESS", "limit": null, "actual": null }
  ],
  "confidence": "medium",
  "chain": "near:testnet",
  "expiresAt": 1796132895
}`;
