import { z } from "zod";
import type { Sql } from "./sql.js";

/** One schema change. `id`s are 1, 2, 3, … with no gaps; a released migration is never edited. */
export interface Migration {
  id: number;
  name: string;
  sql: string;
}

const appliedRow = z.object({ id: z.number().int().positive(), name: z.string() });

/** Any constant works: it only has to be the same in every process that migrates this database. */
const MIGRATION_LOCK = 0x62617265; // "bare"

export class MigrationError extends Error {
  override name = "MigrationError";
}

/** The migration list must be 1..n in order: a gap or a duplicate is a mistake in the code. */
function checkList(migrations: readonly Migration[]) {
  migrations.forEach((m, i) => {
    if (m.id !== i + 1) {
      throw new MigrationError(`migration ${m.name}: id ${m.id}, expected ${i + 1}`);
    }
  });
}

/**
 * Brings the database up to `migrations`, in one transaction under an advisory lock, so two
 * instances starting together cannot both apply a migration, and a failed migration leaves
 * nothing half done. Returns the ids applied now.
 *
 * Refuses (fail-closed) when the database is ahead of the code or a recorded migration has a
 * different name: the process would otherwise run against a schema it does not know.
 */
export async function migrate(sql: Sql, migrations: readonly Migration[]): Promise<number[]> {
  checkList(migrations);
  return sql.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [MIGRATION_LOCK]);
    await tx.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         id integer PRIMARY KEY,
         name text NOT NULL,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`,
    );
    const { rows } = await tx.query("SELECT id, name FROM schema_migrations ORDER BY id");
    const applied = z.array(appliedRow).parse(rows);
    for (const row of applied) {
      const known = migrations[row.id - 1];
      if (!known) {
        throw new MigrationError(
          `the database has migration ${row.id} (${row.name}), which this code does not know`,
        );
      }
      if (known.name !== row.name) {
        throw new MigrationError(
          `migration ${row.id} is ${row.name} in the database but ${known.name} in the code`,
        );
      }
    }
    const pending = migrations.slice(applied.length);
    for (const m of pending) {
      await tx.exec(m.sql);
      await tx.query("INSERT INTO schema_migrations (id, name) VALUES ($1, $2)", [m.id, m.name]);
    }
    return pending.map((m) => m.id);
  });
}
