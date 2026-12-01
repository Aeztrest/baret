import { DECISIONS, FINDING_CODES } from "@baret/core";
import { describe, expect, it } from "vitest";
import { sampleAnswer, sampleRequest } from "./samples.js";

/** The /docs samples must stay true to the API: valid JSON, real codes, a real body. */
describe("/docs samples", () => {
  it("the answer is a verdict with registered finding codes", () => {
    const answer = JSON.parse(sampleAnswer);
    expect(DECISIONS).toContain(answer.decision);
    expect(answer.findings.length).toBeGreaterThan(0);
    for (const f of [...answer.findings, ...answer.firedRules]) {
      expect(FINDING_CODES).toContain(f.code);
    }
    // Blocked exactly when a finding blocks (the verdict schema's rule).
    expect(answer.decision === "blocked").toBe(
      answer.findings.some((f: { blocking: boolean }) => f.blocking),
    );
  });

  it("the request posts a NEAR testnet transaction to /v1/analyze with a key", () => {
    expect(sampleRequest).toContain("/v1/analyze");
    expect(sampleRequest).toContain("x-api-key");
    const body = JSON.parse(
      sampleRequest.slice(sampleRequest.indexOf("'") + 1, sampleRequest.lastIndexOf("'")),
    );
    expect(body).toMatchObject({ chain: "near:testnet", request: { kind: "transaction" } });
  });
});
