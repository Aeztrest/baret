import { PGlite } from "@electric-sql/pglite";
import type { Queryable, Sql } from "../sql.js";

/** A fresh in-memory Postgres behind the store's `Sql` interface. Tests only. */
export async function pgliteSql(): Promise<Sql & { db: PGlite }> {
  const db = await PGlite.create();
  const wrap = (q: Pick<PGlite, "query" | "exec">): Queryable => ({
    query: async (text, params) => ({ rows: (await q.query(text, params)).rows as unknown[] }),
    exec: async (text) => {
      await q.exec(text);
    },
  });
  return {
    db,
    ...wrap(db),
    transaction: (fn) => db.transaction((tx) => fn(wrap(tx))),
    close: () => db.close(),
  };
}
