import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "./migrate.js";
import { PgSql } from "./sql.js";
import { Store } from "./store.js";

/**
 * The production path: node-postgres over the wire protocol, against PGlite served on a local
 * TCP port. One connection, because the socket server serves one client at a time.
 */
let db: PGlite;
let server: PGLiteSocketServer;
let sql: PgSql;

beforeAll(async () => {
  db = await PGlite.create();
  server = new PGLiteSocketServer({ db, port: 0, host: "127.0.0.1" });
  await server.start();
  // One pool for the file: the socket server takes a new client only once the last has gone.
  sql = new PgSql({
    url: `postgresql://postgres@${server.getServerConn()}/postgres`,
    timeoutMs: 5000,
    maxConnections: 1,
  });
});
afterAll(async () => {
  await sql.close();
  await server.stop();
  await db.close();
});

describe("PgSql", () => {
  it("queries with parameters, runs scripts, and migrates", async () => {
    expect((await sql.query("SELECT $1::int + 1 AS n", [41])).rows).toEqual([{ n: 42 }]);
    expect(
      await migrate(sql, [
        { id: 1, name: "t", sql: "CREATE TABLE t (n int); INSERT INTO t VALUES (7);" },
      ]),
    ).toEqual([1]);
    expect((await sql.query("SELECT n FROM t")).rows).toEqual([{ n: 7 }]);
    expect(await new Store(sql).ping()).toBe(true);
  });

  it("rolls a failed transaction back", async () => {
    await sql.exec("CREATE TABLE IF NOT EXISTS r (n int)");
    await expect(
      sql.transaction(async (tx) => {
        await tx.query("INSERT INTO r VALUES (1)");
        throw new Error("stop");
      }),
    ).rejects.toThrow("stop");
    expect((await sql.query("SELECT count(*)::int AS c FROM r")).rows).toEqual([{ c: 0 }]);
  });

  it("fails, and ping answers false, when nothing listens", async () => {
    const nowhere = new PgSql({ url: "postgresql://x@127.0.0.1:1/x", timeoutMs: 1000 });
    try {
      await expect(nowhere.query("SELECT 1")).rejects.toThrow();
      expect(await new Store(nowhere).ping()).toBe(false);
    } finally {
      await nowhere.close();
    }
  });
});
