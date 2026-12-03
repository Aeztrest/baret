import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CheckLogEntry } from "./check-log.js";
import { Store } from "./store.js";
import { pgliteSql } from "./testing/pglite.js";
import type { ThreatScope } from "./threats.js";

let store: Store;
beforeEach(async () => {
  store = new Store(await pgliteSql());
  await store.migrate();
});
afterEach(() => store.close());

/** The taxonomy as the API passes it (a slice of @baret/core THREAT_INDICATORS). */
const scope: ThreatScope = {
  indicators: [
    { code: "KNOWN_MALICIOUS_ADDRESS", key: "address" },
    { code: "APPROVAL_TO_WALLET", key: "spender" },
    { code: "X402_DESTINATION_MISMATCH", key: "actual" },
  ],
  curated: ["KNOWN_MALICIOUS_ADDRESS"],
  confidence: { highCallers: 3, mediumCallers: 2 },
  excludeOrigins: ["https://usebaret.com"],
  excludeOwner: true,
  excludeUserAgents: ["baret-"],
};

const DRAINER = "0xD4a1000000000000000000000000000000000001";
const TOKEN = "0x70ce000000000000000000000000000000000002";
const BAD = "0xbad0000000000000000000000000000000000003";

type Finding = { code: string; values: Record<string, string>; blocking?: boolean };
async function log(
  findings: Finding[],
  over: Partial<CheckLogEntry> = {},
  chain = "eip155:1",
): Promise<void> {
  await store.logCheck({
    caller: "anonymous",
    keyId: null,
    status: 200,
    chain,
    decision: "blocked",
    durationMs: 10,
    engineVersion: "test",
    requestId: `req-${Math.random()}`,
    clientIp: "203.0.113.1",
    userAgent: "test",
    origin: null,
    request: { chain },
    response: {
      decision: "blocked",
      findings: findings.map((f) => ({ severity: "high", blocking: true, ...f })),
    },
    ...over,
  });
}
const phishing = (spender = DRAINER) => ({
  code: "APPROVAL_TO_WALLET",
  values: { spender, contract: TOKEN },
});

describe("threat indicators (TP.12)", () => {
  it("lists the indicator value only: the spender, never the victim's token", async () => {
    await log([phishing()]);
    await log([phishing(DRAINER.toLowerCase())], { clientIp: "203.0.113.2" });
    const page = await store.threatIndicators(scope, { limit: 10 });
    expect(page.nextCursor).toBeNull();
    expect(page.indicators).toHaveLength(1);
    expect(page.indicators[0]).toMatchObject({
      chain: "eip155:1",
      address: DRAINER,
      confidence: "medium",
      seen: { named: 2, blocking: 2, callers: 2 },
      codes: [{ code: "APPROVAL_TO_WALLET", named: 2, blocking: 2 }],
    });
  });

  it("is high on one curated sighting or three callers, and filters by confidence", async () => {
    await log([{ code: "KNOWN_MALICIOUS_ADDRESS", values: { address: BAD } }]);
    await log([phishing()]);
    expect(
      (await store.threatIndicators(scope, { limit: 10, minConfidence: "high" })).indicators.map(
        (i) => i.address,
      ),
    ).toEqual([BAD]);
    await log([phishing()], { clientIp: "203.0.113.2" });
    await log([phishing()], { clientIp: "203.0.113.3" });
    const high = await store.threatIndicators(scope, { limit: 10, minConfidence: "high" });
    expect(high.indicators.map((i) => i.address).sort()).toEqual([BAD, DRAINER].sort());
  });

  it("leaves out codes outside the taxonomy, non-addresses, errors, owner calls, Baret's sites and scripts", async () => {
    await log([{ code: "APPROVAL_UNLIMITED", values: { contract: TOKEN } }]);
    await log([{ code: "X402_DESTINATION_MISMATCH", values: { actual: "no recipient" } }]);
    await log([phishing()], { status: 503 });
    await log([phishing()], { caller: "owner" });
    await log([phishing()], { origin: "https://usebaret.com" });
    await log([phishing()], { userAgent: "baret-benchmark/1" });
    expect((await store.threatIndicators(scope, { limit: 10 })).indicators).toEqual([]);
    // A `_` in the prefix is a character, not a LIKE wildcard.
    await log([phishing()], { userAgent: "baretXbenchmark" });
    const literal = { ...scope, excludeUserAgents: ["baret_"] };
    expect((await store.threatIndicators(literal, { limit: 10 })).indicators).toHaveLength(1);
  });

  it("filters by chain and code, and pages with a cursor in last-seen order", async () => {
    for (let i = 0; i < 5; i++) {
      await log([phishing(`0x${String(i).repeat(40)}`)], {}, i % 2 ? "eip155:8453" : "eip155:1");
    }
    await log([{ code: "KNOWN_MALICIOUS_ADDRESS", values: { address: BAD } }]);
    expect(
      (await store.threatIndicators(scope, { limit: 10, chain: "eip155:8453" })).indicators,
    ).toHaveLength(2);
    expect(
      (await store.threatIndicators(scope, { limit: 10, codes: ["KNOWN_MALICIOUS_ADDRESS"] }))
        .indicators,
    ).toHaveLength(1);
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await store.threatIndicators(
        scope,
        cursor ? { limit: 4, cursor } : { limit: 4 },
      );
      seen.push(...page.indicators.map((i) => i.address));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(seen).toHaveLength(6);
    // Rows logged in the same millisecond tie on last-seen; the cursor breaks ties by chain
    // and address, so no page repeats or skips one.
    expect(new Set(seen).size).toBe(6);
    await expect(store.threatIndicators(scope, { limit: 4, cursor: "nope" })).rejects.toThrow(
      RangeError,
    );
  });

  it("counts per code, chain and UTC day for trends", async () => {
    await log([phishing(), { code: "KNOWN_MALICIOUS_ADDRESS", values: { address: BAD } }]);
    await log([phishing()], {}, "eip155:8453");
    const stats = await store.threatStats(scope, { days: 7 });
    expect(stats).toMatchObject({ findings: 3, indicators: 3 });
    expect(stats.byCode).toEqual([
      { code: "APPROVAL_TO_WALLET", findings: 2, indicators: 2 },
      { code: "KNOWN_MALICIOUS_ADDRESS", findings: 1, indicators: 1 },
    ]);
    expect(stats.byChain[0]).toEqual({ chain: "eip155:1", findings: 2, indicators: 2 });
    expect(stats.perDay.reduce((n, d) => n + d.findings, 0)).toBe(3);
    expect((await store.threatStats(scope, { days: 7, chain: "eip155:8453" })).findings).toBe(1);
    await expect(store.threatStats(scope, { days: 0 })).rejects.toThrow(RangeError);
  });
});
