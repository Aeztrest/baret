import type { Migration } from "./migrate.js";

/**
 * The schema, in order. Append only: a migration that has run anywhere is never edited or
 * removed; a change is a new migration. The first tables come with TP.3 (API keys).
 */
export const MIGRATIONS: readonly Migration[] = [];
