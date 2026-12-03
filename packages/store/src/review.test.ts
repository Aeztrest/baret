import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CheckLogEntry } from "./check-log.js";
import { Store } from "./store.js";
import { pgliteSql } from "./testing/pglite.js";

let store: Store;
beforeEach(async () => {
  store = new Store(await pgliteSql());
  await store.migrate();
});
afterEach(() => store.close());

const NOW = new Date("2026-12-03T12:00:00Z");

async function log(
  id: string,
  decision: string,
  codes: string[],
  over: Partial<CheckLogEntry> = {},
) {
  await store.logCheck({
    caller: "anonymous",
    keyId: null,
    status: 200,
    chain: "near:testnet",
    decision,
    durationMs: 10,
    engineVersion: "test",
    requestId: id,
    clientIp: "203.0.113.1",
    userAgent: "secret-agent",
    origin: null,
    request: { chain: "near:testnet" },
    response: { decision, findings: codes.map((code) => ({ code, values: {} })) },
    ...over,
  });
}

describe("check review (TP.22)", () => {
  it("lists checks with what was asked and answered, never who asked", async () => {
    await log("a", "blocked", ["KNOWN_MALICIOUS_ADDRESS"]);
    const [c] = await store.loggedChecks({ days: 7, now: new Date(), limit: 10 });
    expect(c).toMatchObject({ requestId: "a", decision: "blocked", review: null });
    expect(c?.response).toMatchObject({ decision: "blocked" });
    expect(JSON.stringify(c)).not.toContain("203.0.113.1");
    expect(JSON.stringify(c)).not.toContain("secret-agent");
  });

  it("records a review, replaces it, and refuses an unknown request id", async () => {
    await log("a", "caution", ["REPUTATION_FRESH_ACCOUNT"]);
    expect(
      await store.reviewCheck({ requestId: "a", label: "false_positive", expected: "safe" }),
    ).toBe(true);
    expect(await store.reviewCheck({ requestId: "a", label: "correct", note: "new shop" })).toBe(
      true,
    );
    expect(await store.reviewCheck({ requestId: "nope", label: "correct" })).toBe(false);
    const [c] = await store.loggedChecks({ days: 7, now: new Date(), limit: 10 });
    expect(c?.review).toMatchObject({ label: "correct", expected: null, note: "new shop" });
  });

  it("filters unreviewed, by decision and without the owner's own calls", async () => {
    await log("a", "blocked", []);
    await log("b", "safe", []);
    await log("c", "safe", [], { caller: "owner" });
    await store.reviewCheck({ requestId: "b", label: "correct" });
    const ids = async (q: object) =>
      (await store.loggedChecks({ days: 7, now: new Date(), limit: 10, ...q }))
        .map((c) => c.requestId)
        .sort();
    expect(await ids({ unreviewed: true })).toEqual(["a", "c"]);
    expect(await ids({ decision: "safe" })).toEqual(["b", "c"]);
    expect(await ids({ excludeOwner: true })).toEqual(["a", "b"]);
  });

  it("counts accuracy over reviewed verdicts, per decision and per finding code", async () => {
    await log("a", "blocked", ["KNOWN_MALICIOUS_ADDRESS"]);
    await log("b", "caution", ["REPUTATION_FRESH_ACCOUNT"]);
    await log("c", "caution", ["REPUTATION_FRESH_ACCOUNT"]);
    await log("d", "safe", []);
    await log("e", "blocked", [], { status: 503, decision: null });
    await store.reviewCheck({ requestId: "a", label: "correct" });
    await store.reviewCheck({ requestId: "b", label: "correct" });
    await store.reviewCheck({ requestId: "c", label: "false_positive", expected: "safe" });
    const s = await store.reviewStats(7);
    expect(s).toMatchObject({ verdicts: 4, reviewed: 3 });
    expect(s.accuracy).toBeCloseTo(2 / 3);
    expect(s.byDecision).toContainEqual({ decision: "caution", label: "false_positive", n: 1 });
    expect(s.byCode).toContainEqual({ code: "REPUTATION_FRESH_ACCOUNT", label: "correct", n: 1 });
    expect(s.byCode).toContainEqual({
      code: "REPUTATION_FRESH_ACCOUNT",
      label: "false_positive",
      n: 1,
    });
  });

  it("has no accuracy before anything is reviewed, and bounds the window", async () => {
    expect((await store.reviewStats(7, NOW)).accuracy).toBeNull();
    await expect(store.reviewStats(0)).rejects.toThrow(RangeError);
  });
});
