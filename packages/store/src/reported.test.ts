import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ReportedSourceInfo } from "./reported.js";
import { Store } from "./store.js";
import { pgliteSql } from "./testing/pglite.js";

let store: Store;
beforeEach(async () => {
  store = new Store(await pgliteSql());
  await store.migrate();
});
afterEach(() => store.close());

const INFO: ReportedSourceInfo = {
  source: "scamsniffer",
  licence: "GPL-3.0",
  url: "https://example.test/address.json",
  family: "evm",
  reasonCode: "SCAMSNIFFER_BLACKLIST",
  confidence: "high",
};
const A = "0x00000000000000000000000000000000000000AA";
const B = "0x00000000000000000000000000000000000000bb";
const C = "0x00000000000000000000000000000000000000cc";
const listed = async () => (await store.reportedEntries("evm")).map((e) => e.address);

describe("reported sources (TB.19)", () => {
  it("adds, keeps, drops and restores addresses as the source changes", async () => {
    expect(await store.replaceReported(INFO, [A, B, B])).toEqual({ added: 2, removed: 0, kept: 0 });
    expect(await listed()).toEqual([A.toLowerCase(), B]);

    expect(await store.replaceReported(INFO, [B, C])).toEqual({ added: 1, removed: 1, kept: 1 });
    expect(await listed()).toEqual([B, C]);

    // Listed again: blocking again, not a second row.
    expect(await store.replaceReported(INFO, [A, B, C])).toEqual({
      added: 0,
      removed: 0,
      kept: 3,
    });
    expect(await listed()).toEqual([A.toLowerCase(), B, C]);
    expect((await store.reportedEntries("evm"))[0]?.reasonCode).toBe("SCAMSNIFFER_BLACKLIST");
    expect(await store.reportedEntries("near")).toEqual([]);
  });

  it("records the source's state, and a failure without touching the list", async () => {
    await store.replaceReported(INFO, [A, B]);
    const [ok] = await store.reportedSources();
    expect(ok).toMatchObject({ source: "scamsniffer", entries: 2, error: null });
    expect(ok?.okAt).not.toBeNull();

    await store.reportedFailed(INFO, "too few addresses: 3");
    const [failed] = await store.reportedSources();
    expect(failed).toMatchObject({ entries: 2, error: "too few addresses: 3", okAt: ok?.okAt });
    expect(await listed()).toHaveLength(2);
  });
});
