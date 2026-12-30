import { FINDING_CODES } from "@baret/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  analyzeBody,
  askBaret,
  fromUnits,
  RECORDED,
  SCENARIO_IDS,
  SCENARIOS,
  toUnits,
} from "./payment.js";

/** The landing's live check: a true request, and no answer that is not one. */
afterEach(() => vi.unstubAllGlobals());
const signal = new AbortController().signal;

describe("the payment", () => {
  it("reads and writes USDC amounts exactly", () => {
    expect(toUnits("0.01")).toBe("10000");
    expect(toUnits("1")).toBe("1000000");
    for (const bad of ["", "0", "-1", "1e3", "0.0000001", "1,5"]) expect(toUnits(bad)).toBeNull();
    expect(fromUnits("10000")).toBe("0.01");
    expect(fromUnits("1000000")).toBe("1");
  });

  it("builds a body for every scenario, and none for a bad address", () => {
    for (const id of SCENARIO_IDS) {
      expect(analyzeBody(SCENARIOS[id])).toMatchObject({ chain: "eip155:8453" });
      for (const f of RECORDED[id].findings) expect(FINDING_CODES).toContain(f.code);
    }
    const { asked } = SCENARIOS.match;
    expect(analyzeBody({ asked, signed: { payTo: "0x12", amount: "1" } })).toBeNull();
  });
});

describe("the live answer", () => {
  const answer = (body: unknown, status = 200) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(body), { status })),
    );

  it("is read from the API", async () => {
    answer({ decision: "safe", findings: [], pinnedAt: { kind: "block", value: "7" } });
    expect(await askBaret(SCENARIOS.match, signal)).toEqual({
      decision: "safe",
      findings: [],
      block: "7",
      requestId: null,
    });
  });

  it("is limited, not a verdict, when the visitor asked too often", async () => {
    answer({ error: { code: "rate_limited" } }, 429);
    expect(await askBaret(SCENARIOS.match, signal)).toBe("limited");
  });

  it("is null on an error, an unknown shape or a network failure", async () => {
    answer({ decision: "safe", findings: [] }, 503);
    expect(await askBaret(SCENARIOS.match, signal)).toBeNull();
    answer({ decision: "fine" });
    expect(await askBaret(SCENARIOS.match, signal)).toBeNull();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );
    expect(await askBaret(SCENARIOS.match, signal)).toBeNull();
  });
});
