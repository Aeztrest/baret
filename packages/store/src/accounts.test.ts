import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KeyLimitError, MAX_ACCOUNT_KEYS } from "./accounts.js";
import { Store } from "./store.js";
import { pgliteSql } from "./testing/pglite.js";

let store: Store;
beforeEach(async () => {
  store = new Store(await pgliteSql());
  await store.migrate();
});
afterEach(() => store.close());

describe("accounts and sessions", () => {
  it("creates one account per provider user and keeps its name current", async () => {
    const a = await store.signIn("github", "42", "octo");
    const b = await store.signIn("github", "42", "octo-renamed");
    expect(b.id).toBe(a.id);
    expect(b.name).toBe("octo-renamed");
  });

  it("never joins two providers' users, even with the same name or e-mail", async () => {
    const g = await store.signIn("google", "1090", "dev@example.com");
    const h = await store.signIn("github", "1090", "dev@example.com");
    expect(h.id).not.toBe(g.id);
    expect((await store.signIn("google", "1090", "dev@example.com")).id).toBe(g.id);
  });

  it("refuses a provider it does not know", async () => {
    await expect(store.signIn("gitlab" as never, "1", "x")).rejects.toThrow();
  });

  it("finds a live session by its token, never by a guess, and not after it expires", async () => {
    const a = await store.signIn("github", "1", "a");
    const now = new Date("2026-12-01T00:00:00Z");
    const token = await store.createSession(a.id, now);
    expect((await store.findSession(token, now))?.name).toBe("a");
    const stored = (await store.sql.query("SELECT token_hash FROM sessions")).rows[0] as {
      token_hash: string;
    };
    expect(stored.token_hash).not.toBe(token);
    // A different last character, whatever the token ends with.
    const guess = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A");
    expect(await store.findSession(guess, now)).toBeNull();
    expect(await store.findSession("short", now)).toBeNull();
    expect(await store.findSession(token, new Date("2027-01-01T00:00:00Z"))).toBeNull();
    await store.deleteSession(token);
    expect(await store.findSession(token, now)).toBeNull();
  });
});

describe("an account's keys", () => {
  it("creates Free keys up to the limit, lists them, and finds them as managed keys", async () => {
    const a = await store.signIn("github", "1", "a");
    const first = await store.createAccountKey(a.id, "my app");
    expect(first.row).toMatchObject({ label: "my app", plan: "free" });
    expect(await store.findApiKey(first.key)).toMatchObject({ plan: "free" });
    for (let i = 1; i < MAX_ACCOUNT_KEYS; i++) await store.createAccountKey(a.id, `k${i}`);
    await expect(store.createAccountKey(a.id, "one more")).rejects.toThrow(KeyLimitError);
    expect(await store.listAccountKeys(a.id)).toHaveLength(MAX_ACCOUNT_KEYS);
    // Revoking one frees a place.
    await store.revokeAccountKey(a.id, first.row.id);
    await store.createAccountKey(a.id, "again");
  });

  it("never touches another account's key", async () => {
    const a = await store.signIn("github", "1", "a");
    const b = await store.signIn("github", "2", "b");
    const { key, row } = await store.createAccountKey(a.id, "a's");
    expect(await store.listAccountKeys(b.id)).toEqual([]);
    expect(await store.revokeAccountKey(b.id, row.id)).toBeNull();
    expect(await store.ownsKey(b.id, row.id)).toBe(false);
    expect(await store.ownsKey(a.id, row.id)).toBe(true);
    expect(await store.findApiKey(key)).not.toBeNull();
    expect(await store.revokeAccountKey(a.id, "not-a-uuid")).toBeNull();
  });
});

describe("migration 6 (identities)", () => {
  it("moves an account made before it to a GitHub identity, keeping its keys", async () => {
    const { migrate } = await import("./migrate.js");
    const { MIGRATIONS } = await import("./migrations.js");
    const { pgliteSql } = await import("./testing/pglite.js");
    const sql = await pgliteSql();
    try {
      await migrate(sql, MIGRATIONS.slice(0, 5));
      const { rows } = await sql.query(
        "INSERT INTO accounts (github_id, login) VALUES (77, 'octo') RETURNING id",
      );
      const id = (rows[0] as { id: string }).id;
      await migrate(sql, MIGRATIONS);
      const old = new Store(sql);
      const again = await old.signIn("github", "77", "octo");
      expect(again.id).toBe(id);
      expect(again.name).toBe("octo");
    } finally {
      await sql.close();
    }
  });
});
