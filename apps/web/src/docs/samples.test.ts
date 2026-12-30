import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DECISIONS, FINDING_CODES } from "@baret/core";
import { describe, expect, it } from "vitest";
import chainSamples from "./chain-samples.json";
import {
  sampleAnswer,
  sampleEvm,
  sampleNear,
  sampleRequest,
  sampleStellar,
  sampleThreatsRequest,
} from "./samples.js";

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

  it("the request posts an x402 payment to /v1/analyze with a key", () => {
    expect(sampleRequest).toContain("/v1/analyze");
    expect(sampleRequest).toContain("x-api-key");
    const body = JSON.parse(
      sampleRequest.slice(sampleRequest.indexOf("'") + 1, sampleRequest.lastIndexOf("'")),
    );
    expect(body).toMatchObject({
      chain: "eip155:8453",
      request: { kind: "typed-data" },
      policyTemplate: "balanced",
    });
  });
});

describe("the threat feed sample", () => {
  it("names only real attack classes and a real confidence", async () => {
    const { THREAT_CLASSES, CONFIDENCES } = await import("@baret/core");
    const url = new URL(
      sampleThreatsRequest.slice(
        sampleThreatsRequest.indexOf('"') + 1,
        sampleThreatsRequest.indexOf('"', sampleThreatsRequest.indexOf('"') + 1),
      ),
    );
    expect(url.pathname).toBe("/v1/threats");
    for (const c of (url.searchParams.get("class") ?? "").split(",")) {
      expect(THREAT_CLASSES as readonly string[]).toContain(c);
    }
    expect(CONFIDENCES as readonly string[]).toContain(url.searchParams.get("minConfidence"));
  });
});

describe("the /integrations samples", () => {
  const { cases } = JSON.parse(
    readFileSync(join(import.meta.dirname, "../../../api/benchmark/cases.json"), "utf8"),
  ) as { cases: { id: string; body: unknown }[] };

  it.each([
    [sampleEvm, "eth-eth-transfer"],
    [sampleStellar, "stellar-xlm-payment"],
    [sampleNear, "near-wrap"],
  ])("are benchmark cases the engine is tested on", (sample, id) => {
    const body = JSON.parse(sample.slice(sample.indexOf("'") + 1, sample.lastIndexOf("'")));
    expect(body).toEqual(cases.find((c) => c.id === id)?.body);
  });

  it.each(Object.values(chainSamples))("$case of a chain page is one too", ({ case: id, body }) => {
    expect(body).toEqual(cases.find((c) => c.id === id)?.body);
  });
});
