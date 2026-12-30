import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hashKey, isManagedKey } from "./api-keys.js";
import { Store } from "./store.js";
import { pgliteSql } from "./testing/pglite.js";

let store: Store;
let sql: Awaited<ReturnType<typeof pgliteSql>>;
beforeEach(async () => {
  sql = await pgliteSql();
  store = new Store(sql);
  await store.migrate();
});
afterEach(async () => {
  if (!sql.db.closed) await store.close();
});

describe("API keys", () => {
  it("creates a key once, keeps only its hash, and finds its owner", async () => {
    const { key, row } = await store.createApiKey("  pilot wallet  ");
    expect(isManagedKey(key)).toBe(true);
    expect(row).toMatchObject({
      label: "pilot wallet",
      prefix: key.slice(0, 10),
      revoked_at: null,
    });
    const stored = (await sql.query("SELECT * FROM api_keys")).rows[0] as Record<string, unknown>;
    expect(stored.key_hash).toBe(hashKey(key));
    expect(JSON.stringify(stored)).not.toContain(key);
    expect(await store.findApiKey(key)).toEqual({
      id: row.id,
      prefix: row.prefix,
      label: "pilot wallet",
      plan: "free",
      accountId: null,
      monthlyChecks: 10_000,
      perMinute: 60,
      threatFeed: false,
    });
  });

  it("does not find an unknown, malformed or revoked key", async () => {
    const { key, row } = await store.createApiKey("a");
    const other = `bk_${"A".repeat(43)}`;
    expect(await store.findApiKey(other)).toBeNull();
    expect(await store.findApiKey("k1")).toBeNull();
    expect(await store.revokeApiKey(row.prefix)).toHaveLength(1);
    expect(await store.findApiKey(key)).toBeNull();
    expect(await store.revokeApiKey(row.id)).toEqual([]);
    expect((await store.listApiKeys())[0]?.revoked_at).toBeInstanceOf(Date);
  });

  it("revokes none when a prefix names more than one live key", async () => {
    const a = await store.createApiKey("a");
    const b = await store.createApiKey("b");
    await sql.query("UPDATE api_keys SET prefix = 'bk_same'");
    await expect(store.revokeApiKey("bk_same")).rejects.toThrow(/2 live keys/);
    expect(await store.revokeApiKey(a.row.id)).toHaveLength(1);
    expect(await store.findApiKey(b.key)).not.toBeNull();
  });

  it("refuses a key without a label", async () => {
    await expect(store.createApiKey(" ")).rejects.toThrow(/label/);
  });

  it("throws, not null, when the database cannot be read", async () => {
    const { key } = await store.createApiKey("a");
    await sql.close();
    await expect(store.findApiKey(key)).rejects.toThrow();
  });
});
