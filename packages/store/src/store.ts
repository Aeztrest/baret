import {
  type ApiKeyOwner,
  type ApiKeyRow,
  createApiKey,
  findApiKey,
  listApiKeys,
  revokeApiKey,
} from "./api-keys.js";
import { type CheckLogEntry, logCheck } from "./check-log.js";
import { type DataReport, dataReport } from "./data-report.js";
import { type Migration, migrate } from "./migrate.js";
import { MIGRATIONS } from "./migrations.js";
import { PgSql, type Sql } from "./sql.js";
import { countCheck, type UsageRow, usageOf } from "./usage.js";

/** The API's store (ADR-0016). Features (keys, usage, check log) add their methods here. */
export class Store {
  constructor(
    readonly sql: Sql,
    private readonly migrations: readonly Migration[] = MIGRATIONS,
  ) {}

  /** Applies pending migrations; the API retries it until it passes (ADR-0017, apps/api/src/store-gate.ts). */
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

  /** A new key, shown once: only its hash is kept. */
  createApiKey(label: string): Promise<{ key: string; row: ApiKeyRow }> {
    return createApiKey(this.sql, label);
  }

  /** Throws when the database cannot be read: the caller must not treat that as "unknown key". */
  findApiKey(key: string): Promise<ApiKeyOwner | null> {
    return findApiKey(this.sql, key);
  }

  listApiKeys(): Promise<ApiKeyRow[]> {
    return listApiKeys(this.sql);
  }

  revokeApiKey(idOrPrefix: string): Promise<ApiKeyRow[]> {
    return revokeApiKey(this.sql, idOrPrefix);
  }

  /** One check answered with a verdict, for a managed key. */
  countCheck(keyId: string, chain: string, at: Date = new Date()): Promise<void> {
    return countCheck(this.sql, keyId, chain, at);
  }

  usageOf(keyId: string, days: number, now: Date = new Date()): Promise<UsageRow[]> {
    return usageOf(this.sql, keyId, days, now);
  }

  /** One `/v1/analyze` call for the check log (TP.5). */
  logCheck(entry: CheckLogEntry): Promise<void> {
    return logCheck(this.sql, entry);
  }

  /** What the check log holds over the last `days` days (TP.6). */
  dataReport(days: number, now: Date = new Date()): Promise<DataReport> {
    return dataReport(this.sql, days, now);
  }

  close(): Promise<void> {
    return this.sql.close();
  }
}

export function openStore(options: { url: string; timeoutMs: number }): Store {
  return new Store(new PgSql(options));
}
