import { PGlite } from "@electric-sql/pglite";
import type { Queryable, Sql } from "../sql.js";

/**
 * Engines closed by an earlier test of the same file. Starting one takes over a second
 * (Postgres in WebAssembly); emptying it takes milliseconds.
 */
const idle: PGlite[] = [];

/** Back to a new database: no tables, no session settings. */
async function emptied(db: PGlite): Promise<PGlite> {
  await db.exec("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await db.exec("DISCARD ALL");
  return db;
}

/**
 * An empty in-memory Postgres behind the store's `Sql` interface. Tests only. Two open at
 * once never share an engine, and one that was closed answers nothing more.
 */
export async function pgliteSql(): Promise<Sql & { db: PGlite }> {
  const used = idle.pop();
  const db = used ? await emptied(used) : await PGlite.create();
  let closed = false;
  const open = () => {
    if (closed) throw new Error("the database is closed");
  };
  const wrap = (q: Pick<PGlite, "query" | "exec">): Queryable => ({
    query: async (text, params) => {
      open();
      return { rows: (await q.query(text, params)).rows as unknown[] };
    },
    exec: async (text) => {
      open();
      await q.exec(text);
    },
  });
  return {
    db,
    ...wrap(db),
    transaction: async (fn) => {
      open();
      return db.transaction((tx) => fn(wrap(tx)));
    },
    close: async () => {
      if (closed) return;
      closed = true;
      idle.push(db);
    },
  };
}
