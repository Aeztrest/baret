import { afterEach, describe, expect, it } from "vitest";
import { type Migration, MigrationError, migrate } from "./migrate.js";
import { MIGRATIONS } from "./migrations.js";
import { Store } from "./store.js";
import { pgliteSql } from "./testing/pglite.js";

const ONE: Migration = {
  id: 1,
  name: "widgets",
  sql: "CREATE TABLE widgets (id integer PRIMARY KEY); CREATE INDEX widgets_id ON widgets (id);",
};
const TWO: Migration = { id: 2, name: "widget_names", sql: "ALTER TABLE widgets ADD name text;" };

let open: { close(): Promise<void> }[] = [];
async function fresh() {
  const sql = await pgliteSql();
  open.push(sql);
  return sql;
}
afterEach(async () => {
  await Promise.all(open.map((s) => s.close()));
  open = [];
});

const tables = async (sql: Awaited<ReturnType<typeof pgliteSql>>) =>
  (
    await sql.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1",
    )
  ).rows.map((r) => (r as { table_name: string }).table_name);

describe("migrate", () => {
  it("applies pending migrations once, in order, and records them", async () => {
    const sql = await fresh();
    expect(await migrate(sql, [ONE])).toEqual([1]);
    expect(await migrate(sql, [ONE, TWO])).toEqual([2]);
    expect(await migrate(sql, [ONE, TWO])).toEqual([]);
    expect(await tables(sql)).toEqual(["schema_migrations", "widgets"]);
    await sql.query("INSERT INTO widgets (id, name) VALUES (1, 'a')");
  });

  it("leaves nothing behind when a migration fails", async () => {
    const sql = await fresh();
    const broken: Migration = { id: 2, name: "broken", sql: "ALTER TABLE nowhere ADD x int;" };
    await expect(migrate(sql, [ONE, broken])).rejects.toThrow();
    // Both ran in one transaction: the first is rolled back with the second.
    expect(await tables(sql)).toEqual([]);
  });

  it("refuses a database that is ahead of the code", async () => {
    const sql = await fresh();
    await migrate(sql, [ONE, TWO]);
    await expect(migrate(sql, [ONE])).rejects.toThrow(MigrationError);
  });

  it("refuses a recorded migration whose name changed", async () => {
    const sql = await fresh();
    await migrate(sql, [ONE]);
    await expect(migrate(sql, [{ ...ONE, name: "gadgets" }])).rejects.toThrow(/gadgets/);
  });

  it("refuses a list with a gap or a duplicate", async () => {
    const sql = await fresh();
    await expect(migrate(sql, [TWO])).rejects.toThrow(MigrationError);
    await expect(migrate(sql, [ONE, ONE])).rejects.toThrow(MigrationError);
  });
});

describe("Store", () => {
  it("migrates the shipped list and answers ping", async () => {
    const store = new Store(await fresh());
    expect(await store.migrate()).toEqual(MIGRATIONS.map((m) => m.id));
    expect(await store.ping()).toBe(true);
  });

  it("answers false, not an error, when the database is gone", async () => {
    const sql = await pgliteSql();
    const store = new Store(sql);
    await sql.close();
    expect(await store.ping()).toBe(false);
  });
});
