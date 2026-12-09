import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Store } from "./store.js";
import { pgliteSql } from "./testing/pglite.js";

let store: Store;
beforeEach(async () => {
  store = new Store(await pgliteSql());
  await store.migrate();
});
afterEach(() => store.close());

describe("policies bound to a key (TB.3c)", () => {
  it("keeps one policy per key and chain, replaces it, and unbinds it", async () => {
    const { row: a } = await store.createApiKey("a");
    const { row: b } = await store.createApiKey("b");
    expect(await store.keyPolicy(a.id, "eip155:8453")).toBeNull();
    await store.setKeyPolicy(a.id, "eip155:8453", { version: 2, n: 1 });
    await store.setKeyPolicy(a.id, "eip155:8453", { version: 2, n: 2 });
    await store.setKeyPolicy(a.id, "near:mainnet", { version: 2, n: 3 });
    expect(await store.keyPolicy(a.id, "eip155:8453")).toEqual({ version: 2, n: 2 });
    expect(await store.keyPolicy(b.id, "eip155:8453")).toBeNull();
    expect((await store.keyPolicies(a.id)).map((r) => r.chain)).toEqual([
      "eip155:8453",
      "near:mainnet",
    ]);
    await store.setKeyPolicy(a.id, "eip155:8453", null);
    expect(await store.keyPolicy(a.id, "eip155:8453")).toBeNull();
  });
});
