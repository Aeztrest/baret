import { describe, expect, it } from "vitest";
import { FINDING_CODES } from "./findings.js";
import {
  THREAT_CLASSES,
  THREAT_INDICATORS,
  type ThreatIndicatorSpec,
  threatClassOf,
  threatCodesOf,
} from "./threats.js";

describe("threat taxonomy", () => {
  it("lists only registered codes, each with the value key that holds the indicator", () => {
    for (const [code, spec] of Object.entries(THREAT_INDICATORS) as [
      string,
      ThreatIndicatorSpec,
    ][]) {
      expect(FINDING_CODES).toContain(code);
      expect(spec.keys.length).toBeGreaterThan(0);
    }
  });

  it("gives every class at least one code", () => {
    for (const c of THREAT_CLASSES) expect(threatCodesOf([c]).length).toBeGreaterThan(0);
  });

  it("never names the victim's token as the threat, and leaves honest shapes out", () => {
    expect(THREAT_INDICATORS.APPROVAL_TO_WALLET.keys).toEqual(["spender"]);
    expect(threatClassOf("APPROVAL_UNLIMITED")).toBeNull();
    expect(threatClassOf("NFT_OPERATOR_GRANTED")).toBeNull();
    expect(threatClassOf("AUTHORITY_CHANGE")).toBeNull();
  });
});
