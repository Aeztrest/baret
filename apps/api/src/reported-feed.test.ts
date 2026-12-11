import { Store } from "@baret/store";
import { pgliteSql } from "@baret/store/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FEED_SOURCES, type FeedSource, ReportedFeed } from "./reported-feed.js";

const HOUR = 3_600_000;
const addr = (i: number) => `0x${i.toString(16).padStart(40, "0")}`;
const SOURCE: FeedSource = { ...(FEED_SOURCES.scamsniffer as FeedSource), minEntries: 3 };
const FIXED = new Map([[addr(1).toUpperCase().replace("0X", "0x"), "SANCTIONED"]]);

let store: Store;
let now: number;
let body: unknown;
let calls: number;
const fetcher = (async () => {
  calls += 1;
  return new Response(JSON.stringify(body), { status: 200 });
}) as typeof fetch;
const feed = (options = {}) =>
  new ReportedFeed(store, [SOURCE], { fetch: fetcher, now: () => now, ...options });

beforeEach(async () => {
  store = new Store(await pgliteSql());
  await store.migrate();
  now = Date.parse("2026-12-11T00:00:00Z");
  body = [addr(1), addr(2), addr(3), addr(4), "not an address"];
  calls = 0;
});
afterEach(() => store.close());

describe("fetched reported lists (TB.19, ADR-0025)", () => {
  it("fails closed until a list is loaded, then serves it with the fixed list winning", async () => {
    const f = feed();
    expect(() => f.list("evm", FIXED)).toThrow("not loaded");
    await f.tick();
    const list = f.list("evm", FIXED);
    expect(list.get(addr(1))).toBe("SANCTIONED");
    expect(list.get(addr(2))).toBe("SCAMSNIFFER_BLACKLIST");
    expect(list.size).toBe(4);
    expect(f.covers("evm")).toBe(true);
    expect(f.covers("near")).toBe(false);
  });

  it("fetches again only when due, and fails closed when the list grows too old", async () => {
    const f = feed();
    await f.tick();
    await f.tick();
    expect(calls).toBe(1);
    now += 6 * HOUR;
    await f.tick();
    expect(calls).toBe(2);
    // The source answers nothing usable from now on: the last good list is kept...
    body = [];
    now += 6 * HOUR;
    await f.tick();
    expect(f.list("evm", FIXED).size).toBe(4);
    expect((await store.reportedSources())[0]?.error).toMatch(/too few/);
    // ...until its last good fetch (6 hours in) is more than 72 hours old.
    now += 67 * HOUR;
    await f.tick();
    expect(() => f.list("evm", FIXED)).toThrow("older than 72 hours");
  });

  it("refuses a list that halves, and drops what the source drops", async () => {
    const f = feed();
    await f.tick();
    body = [addr(2)];
    now += 6 * HOUR;
    await f.tick();
    expect(f.list("evm", FIXED).size).toBe(4);
    body = [addr(2), addr(3), addr(5)];
    now += 6 * HOUR;
    await f.tick();
    const list = f.list("evm", FIXED);
    expect([...list.keys()].sort()).toEqual([addr(1), addr(2), addr(3), addr(5)]);
  });

  it("does not throw when the store is down", async () => {
    await store.close();
    const f = feed();
    await expect(f.tick()).resolves.toBeUndefined();
    expect(f.loaded).toBe(false);
    store = new Store(await pgliteSql());
  });
});
