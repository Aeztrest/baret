import { getChain, policyContext } from "@baret/chains";
import { createPolicy, guardPolicySchema } from "@baret/core";
import { describe, expect, it } from "vitest";
import { applyDraft, draftOf } from "./rules.js";

const chain = getChain("eip155:8453");
if (!chain) throw new Error("no Base in the registry");
const PAYEE = "0x21a31Ee1afC51d94C2eFcCAa2092aD1028285549";
const base = createPolicy("strict", policyContext(chain));
const site = { origin: "https://api.example.com", payTo: PAYEE, maxPrice: "0.05" };

describe("the dashboard's spending rules", () => {
  it("shows caps in whole units and saves them back unchanged", () => {
    const draft = draftOf(base, chain);
    expect(draft.caps).toEqual({
      perTx: "1",
      perHour: "5",
      perDay: "20",
      approveAbove: "",
      alertAtPercent: "",
    });
    expect(applyDraft(base, draft, chain)).toEqual(base);
  });

  it("pins a site's account and price, allows only it, and keeps every other rule", () => {
    const draft = draftOf(base, chain);
    const next = applyDraft(base, { ...draft, merchants: [site] }, chain);
    if (typeof next === "string") throw new Error(next);
    expect(guardPolicySchema.safeParse(next).success).toBe(true);
    expect(next.core.x402.allowedMerchantOrigins).toEqual([site.origin]);
    expect(next.core.x402.merchants[0]).toMatchObject({
      payTo: [`eip155:8453:${PAYEE}`],
      maxPrice: [{ max: "50000" }],
    });
    expect({ ...next.core, x402: null }).toEqual({ ...base.core, x402: null });
    expect(draftOf(next, chain).merchants).toEqual([site]);
  });

  it("sets, shows and clears the alert near the daily cap", () => {
    const draft = draftOf(base, chain);
    const at = (caps: Partial<typeof draft.caps>) =>
      applyDraft(base, { ...draft, caps: { ...draft.caps, ...caps } }, chain);
    const next = at({ alertAtPercent: "80" });
    if (typeof next === "string") throw new Error(next);
    expect(guardPolicySchema.safeParse(next).success).toBe(true);
    expect(draftOf(next, chain).caps.alertAtPercent).toBe("80");
    expect(applyDraft(next, draftOf(next, chain), chain)).toEqual(next);
    expect(applyDraft(next, draft, chain)).toEqual(base);
    for (const bad of ["0", "101", "8.5", "x"]) expect(at({ alertAtPercent: bad })).toBe("percent");
    expect(at({ alertAtPercent: "80", perDay: "" })).toBe("percent");
  });

  it("refuses what would silently mean something else", () => {
    const draft = draftOf(base, chain);
    const withSite = (part: Partial<typeof site>) =>
      applyDraft(base, { ...draft, merchants: [{ ...site, ...part }] }, chain);
    expect(withSite({ payTo: "" })).toBe("payTo");
    expect(withSite({ origin: "http://api.example.com" })).toBe("origin");
    expect(withSite({ origin: "https://api.example.com/v1" })).toBe("origin");
    expect(withSite({ maxPrice: "0.0000001" })).toBe("amount");
    expect(applyDraft(base, { ...draft, merchants: [site, site] }, chain)).toBe("twice");
    expect(applyDraft(base, { ...draft, caps: { ...draft.caps, perTx: "-1" } }, chain)).toBe(
      "amount",
    );
  });
});
