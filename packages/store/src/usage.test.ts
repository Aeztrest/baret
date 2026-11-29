import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Store } from "./store.js";
import { pgliteSql } from "./testing/pglite.js";

let store: Store;
beforeEach(async () => {
  store = new Store(await pgliteSql());
  await store.migrate();
});
afterEach(() => store.close());

const at = (iso: string) => new Date(iso);

describe("usage", () => {
  it("counts per key, chain and UTC day", async () => {
    const { row: a } = await store.createApiKey("a");
    const { row: b } = await store.createApiKey("b");
    await store.countCheck(a.id, "eip155:10143", at("2026-11-29T23:59:59Z"));
    await store.countCheck(a.id, "eip155:10143", at("2026-11-29T00:00:00Z"));
    await store.countCheck(a.id, "near:testnet", at("2026-11-29T12:00:00Z"));
    await store.countCheck(a.id, "eip155:10143", at("2026-11-30T00:00:00Z"));
    await store.countCheck(b.id, "eip155:10143", at("2026-11-29T12:00:00Z"));
    expect(await store.usageOf(a.id, 30, at("2026-11-30T08:00:00Z"))).toEqual([
      { day: "2026-11-30", chain: "eip155:10143", checks: 1 },
      { day: "2026-11-29", chain: "eip155:10143", checks: 2 },
      { day: "2026-11-29", chain: "near:testnet", checks: 1 },
    ]);
  });

  it("returns only the window asked for, today included", async () => {
    const { row } = await store.createApiKey("a");
    await store.countCheck(row.id, "near:testnet", at("2026-11-28T12:00:00Z"));
    await store.countCheck(row.id, "near:testnet", at("2026-11-29T12:00:00Z"));
    const now = at("2026-11-29T13:00:00Z");
    expect((await store.usageOf(row.id, 1, now)).map((r) => r.day)).toEqual(["2026-11-29"]);
    expect(await store.usageOf(row.id, 2, now)).toHaveLength(2);
  });

  it("refuses a window outside 1..90 days and a key that does not exist", async () => {
    await expect(store.usageOf("0b6b9a4e-0000-4000-8000-000000000001", 0)).rejects.toThrow(
      RangeError,
    );
    await expect(store.usageOf("0b6b9a4e-0000-4000-8000-000000000001", 91)).rejects.toThrow(
      RangeError,
    );
    await expect(
      store.countCheck("0b6b9a4e-0000-4000-8000-000000000001", "near:testnet"),
    ).rejects.toThrow();
  });
});
