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

  it("knows which identity an account is reached through", async () => {
    const a = await store.signIn("github", "42", "octo");
    expect(await store.hasIdentity(a.id, ["github:7", "github:42"])).toBe(true);
    expect(await store.hasIdentity(a.id, ["google:42", "github:4"])).toBe(false);
    expect(await store.hasIdentity(a.id, [])).toBe(false);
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

describe("one plan for an account's keys (TP.7b)", () => {
  const now = new Date("2026-12-20T12:00:00Z");
  const checks = (keyId: string, n: number) =>
    store.sql.query(
      "INSERT INTO usage_daily (key_id, chain, day, checks) VALUES ($1, 'near:testnet', '2026-12-10', $2)",
      [keyId, n],
    );

  it("adds up every key of the account, revoked ones too, and no other key", async () => {
    const a = await store.signIn("github", "1", "a");
    const b = await store.signIn("github", "2", "b");
    const one = (await store.createAccountKey(a.id, "one")).row;
    const two = (await store.createAccountKey(a.id, "two")).row;
    const other = (await store.createAccountKey(b.id, "other")).row;
    const pilot = (await store.createApiKey("pilot")).row;
    const pilot2 = (await store.createApiKey("pilot 2")).row;
    await checks(one.id, 5);
    await checks(two.id, 7);
    await checks(other.id, 100);
    await checks(pilot.id, 30);
    await store.revokeAccountKey(a.id, two.id);
    expect(await store.quotaUsage(one.id, now)).toBe(12);
    expect(await store.monthUsage(one.id, now)).toBe(5);
    expect(await store.quotaUsage(pilot.id, now)).toBe(30);
    // Keys without an account never share: no account is not a common one.
    expect(await store.quotaUsage(pilot2.id, now)).toBe(0);
    expect(await store.accountPlan(a.id, now)).toMatchObject({
      name: "free",
      monthly_checks: 10_000,
      used: 12,
    });
  });

  it("moves all keys of an account, later ones too, and leaves other keys", async () => {
    const a = await store.signIn("github", "1", "a");
    const one = await store.createAccountKey(a.id, "one");
    const two = await store.createAccountKey(a.id, "two");
    const pilot = await store.createApiKey("pilot");
    expect(await store.setKeyPlan(one.row.prefix, "builder")).toMatchObject([{ plan: "builder" }]);
    expect(await store.findApiKey(two.key)).toMatchObject({ plan: "builder", accountId: a.id });
    expect((await store.createAccountKey(a.id, "three")).row.plan).toBe("builder");
    expect((await store.listAccountKeys(a.id)).map((k) => k.plan)).toEqual(
      Array(3).fill("builder"),
    );
    expect(await store.findApiKey(pilot.key)).toMatchObject({ plan: "free", accountId: null });
  });
});

describe("migration 21 (account_plans)", () => {
  it("gives an account the largest plan of its live keys", async () => {
    const { migrate } = await import("./migrate.js");
    const { MIGRATIONS } = await import("./migrations.js");
    const sql = await pgliteSql();
    try {
      await migrate(sql, MIGRATIONS.slice(0, 20));
      const plans: Record<string, [string, boolean][]> = {
        none: [],
        free: [["free", true]],
        paid: [
          ["starter", true],
          ["growth", true],
          ["unlimited", false],
        ],
        owner: [
          ["scale", true],
          ["unlimited", true],
        ],
      };
      for (const [name, keys] of Object.entries(plans)) {
        const { rows } = await sql.query("INSERT INTO accounts (name) VALUES ($1) RETURNING id", [
          name,
        ]);
        for (const [i, [plan, live]] of keys.entries()) {
          await sql.query(
            `INSERT INTO api_keys (key_hash, prefix, label, plan, account_id, revoked_at)
             VALUES ($1, 'bk_x', 'x', $2, $3, $4)`,
            [`${name}${i}`, plan, (rows[0] as { id: string }).id, live ? null : "2026-12-01"],
          );
        }
      }
      await migrate(sql, MIGRATIONS);
      const { rows } = await sql.query("SELECT name, plan FROM accounts ORDER BY name");
      expect(rows).toEqual([
        { name: "free", plan: "free" },
        { name: "none", plan: "free" },
        { name: "owner", plan: "unlimited" },
        { name: "paid", plan: "growth" },
      ]);
    } finally {
      await sql.close();
    }
  });
});
