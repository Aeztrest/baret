import type { Migration } from "./migrate.js";

/**
 * The schema, in order. Append only: a migration that has run anywhere is never edited or
 * removed; a change is a new migration.
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    id: 1,
    name: "api_keys",
    // Only the SHA-256 of a key is kept: a leaked table gives no usable key. The prefix is
    // the key's public start, shown in lists and logs so a key can be named without itself.
    sql: `
      CREATE TABLE api_keys (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        key_hash text NOT NULL UNIQUE,
        prefix text NOT NULL,
        label text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        revoked_at timestamptz
      );
      CREATE INDEX api_keys_prefix ON api_keys (prefix);
    `,
  },
];
