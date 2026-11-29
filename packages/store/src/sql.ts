import pg from "pg";

/** One query, with positional parameters ($1, $2, …). Rows are unknown until a schema reads them. */
export interface Queryable {
  query(text: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
  /** Several statements, no parameters (a migration's script). */
  exec(text: string): Promise<void>;
}

/**
 * The store's whole view of a database: queries, a transaction on one connection, and close.
 * Production uses node-postgres (`PgSql`); tests use PGlite, a real Postgres in WebAssembly,
 * behind the same interface, so every query the store runs is checked by Postgres itself.
 */
export interface Sql extends Queryable {
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export interface PgOptions {
  url: string;
  /** Per query and per connection attempt; a stuck database must not hang a request. */
  timeoutMs: number;
  /** Connections kept open by this process. */
  maxConnections?: number;
}

export class PgSql implements Sql {
  private readonly pool: pg.Pool;

  constructor(options: PgOptions) {
    this.pool = new pg.Pool({
      connectionString: options.url,
      max: options.maxConnections ?? 5,
      connectionTimeoutMillis: options.timeoutMs,
      query_timeout: options.timeoutMs,
    });
    // An idle connection that drops (database restart) must not crash the process; the
    // next query gets a new connection or fails on its own.
    this.pool.on("error", () => {});
  }

  async query(text: string, params?: unknown[]) {
    const result = await this.pool.query(text, params);
    return { rows: result.rows as unknown[] };
  }

  async exec(text: string): Promise<void> {
    // Without parameters node-postgres uses the simple protocol, which runs several statements.
    await this.pool.query(text);
  }

  async transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await fn({
        query: async (text, params) => ({ rows: (await client.query(text, params)).rows }),
        exec: async (text) => {
          await client.query(text);
        },
      });
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  close(): Promise<void> {
    return this.pool.end();
  }
}
