import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Store } from "./store.js";
import { pgliteSql } from "./testing/pglite.js";
import { nextMonthStart } from "./usage.js";

let store: Store;
beforeEach(async () => {
  store = new Store(await pgliteSql());
  await store.migrate();
});
afterEach(() => store.close());

describe("plans", () => {
  it("ships Free, the paid plans (D13) and an unlimited one; only that one reads the feed", async () => {
    expect(await store.listPlans()).toEqual([
      { name: "free", monthly_checks: 10_000, per_minute: 60, threat_feed: false },
      { name: "starter", monthly_checks: 20_000, per_minute: 60, threat_feed: false },
      { name: "builder", monthly_checks: 60_000, per_minute: 120, threat_feed: false },
      { name: "growth", monthly_checks: 250_000, per_minute: 300, threat_feed: false },
      { name: "scale", monthly_checks: 1_000_000, per_minute: 600, threat_feed: false },
      { name: "unlimited", monthly_checks: null, per_minute: 600, threat_feed: true },
    ]);
  });

  it("puts a new key on Free, and the lookup carries the plan's quota", async () => {
    const { key, row } = await store.createApiKey("a");
    expect(row.plan).toBe("free");
    expect(await store.findApiKey(key)).toMatchObject({
      plan: "free",
      monthlyChecks: 10_000,
      perMinute: 60,
    });
    const moved = await store.setKeyPlan(row.prefix, "unlimited");
    expect(moved).toHaveLength(1);
    expect(await store.findApiKey(key)).toMatchObject({
      plan: "unlimited",
      monthlyChecks: null,
      perMinute: 600,
    });
  });

  it("refuses a plan that does not exist", async () => {
    await expect(store.createApiKey("a", "gold")).rejects.toThrow(
      "unknown plan gold (plans: builder, free, growth, scale, starter, unlimited)",
    );
    const { row } = await store.createApiKey("b");
    await expect(store.setKeyPlan(row.id, "gold")).rejects.toThrow(/unknown plan gold/);
  });

  it("counts this UTC calendar month only", async () => {
    const { row } = await store.createApiKey("a");
    await store.countCheck(row.id, "near:testnet", new Date("2026-11-30T23:59:59Z"));
    await store.countCheck(row.id, "near:testnet", new Date("2026-12-01T00:00:00Z"));
    await store.countCheck(row.id, "eip155:10143", new Date("2026-12-15T10:00:00Z"));
    const now = new Date("2026-12-20T12:00:00Z");
    expect(await store.monthUsage(row.id, now)).toBe(2);
    expect(await store.monthUsage(row.id, new Date("2026-11-30T12:00:00Z"))).toBe(1);
    expect(nextMonthStart(now).toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("counts data reads per route and day, apart from checks (TP.8b)", async () => {
    const { row } = await store.createApiKey("a");
    const at = new Date("2026-12-03T10:00:00Z");
    await store.countLookup(row.id, "threats", at);
    await store.countLookup(row.id, "threats", at);
    await store.countLookup(row.id, "reputation", at);
    expect(await store.lookupsOf(row.id, 7, at)).toEqual([
      { day: "2026-12-03", route: "reputation", lookups: 1 },
      { day: "2026-12-03", route: "threats", lookups: 2 },
    ]);
    expect(await store.monthUsage(row.id, at)).toBe(0);
  });
});
