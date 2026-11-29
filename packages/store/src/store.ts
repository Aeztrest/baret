import { type Migration, migrate } from "./migrate.js";
import { MIGRATIONS } from "./migrations.js";
import { PgSql, type Sql } from "./sql.js";

/** The API's store (ADR-0016). Features (keys, usage, check log) add their methods here. */
export class Store {
  constructor(
    readonly sql: Sql,
    private readonly migrations: readonly Migration[] = MIGRATIONS,
  ) {}

  /** Applies pending migrations; the API calls it once at start-up and refuses to boot if it throws. */
  migrate(): Promise<number[]> {
    return migrate(this.sql, this.migrations);
  }

  /** Whether the database answers now (`/health/ready`). Never throws. */
  async ping(): Promise<boolean> {
    try {
      await this.sql.query("SELECT 1");
      return true;
    } catch {
      return false;
    }
  }

  close(): Promise<void> {
    return this.sql.close();
  }
}

export function openStore(options: { url: string; timeoutMs: number }): Store {
  return new Store(new PgSql(options));
}
