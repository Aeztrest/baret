import { z } from "zod";
import type { Queryable, Sql } from "./sql.js";

/**
 * Public lists of reported addresses that the API fetches and keeps here, never in the
 * repository (TB.19, ADR-0025): a source's licence may not allow committing its data. One row
 * per source (licence, reason code, when it was last fetched) and one per address it lists.
 * An address a source drops is kept with `removed_at`, so the history stays; it no longer
 * blocks. Addresses are stored lower case.
 */
export interface ReportedSourceInfo {
  /** Short id, e.g. `scamsniffer`. */
  source: string;
  /** SPDX id of the data's licence. */
  licence: string;
  url: string;
  /** The family whose addresses it lists (`evm`). */
  family: string;
  /** The verdict's `registry.reasonCode` for an address on it. */
  reasonCode: string;
  confidence: "high" | "medium" | "low";
}

export interface ReportedSync {
  added: number;
  removed: number;
  kept: number;
}

export interface ReportedEntry {
  address: string;
  source: string;
  reasonCode: string;
}

export interface ReportedSourceState extends ReportedSourceInfo {
  fetchedAt: string | null;
  /** The last fetch that replaced the list. */
  okAt: string | null;
  entries: number;
  error: string | null;
}

const int = z.coerce.number().int();
const iso = z.coerce
  .date()
  .nullable()
  .transform((d) => d?.toISOString() ?? null);
const stateRow = z.object({
  source: z.string(),
  licence: z.string(),
  url: z.string(),
  family: z.string(),
  reason_code: z.string(),
  confidence: z.enum(["high", "medium", "low"]),
  fetched_at: iso,
  ok_at: iso,
  entries: int,
  error: z.string().nullable(),
});

/** One writer at a time across API instances; the number is this feature's own. */
const LOCK = 7_402_019;

async function upsertSource(q: Queryable, s: ReportedSourceInfo): Promise<void> {
  await q.query(
    `INSERT INTO reported_sources (source, licence, url, family, reason_code, confidence)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (source) DO UPDATE SET licence = $2, url = $3, family = $4,
       reason_code = $5, confidence = $6`,
    [s.source, s.licence, s.url, s.family, s.reasonCode, s.confidence],
  );
}

/**
 * Replaces one source's list with what it publishes at `at`, the caller's clock (so the
 * caller's "is it due" and "is it too old" read the same clock as what is stored): new addresses are added, ones still
 * listed are kept (`last_seen`), ones it dropped get `removed_at`; one listed again is
 * restored. Returns null, writing nothing, when another instance holds the lock.
 */
export async function replaceReported(
  sql: Sql,
  info: ReportedSourceInfo,
  addresses: readonly string[],
  at: Date = new Date(),
): Promise<ReportedSync | null> {
  const list = [...new Set(addresses.map((a) => a.toLowerCase()))];
  return sql.transaction(async (tx) => {
    const [lock] = (await tx.query("SELECT pg_try_advisory_xact_lock($1) AS ok", [LOCK])).rows as {
      ok: boolean;
    }[];
    if (!lock?.ok) return null;
    await upsertSource(tx, info);
    const counts = (rows: unknown[]) => z.array(z.object({ n: int })).parse(rows)[0]?.n ?? 0;
    const removed = counts(
      (
        await tx.query(
          `WITH gone AS (
             UPDATE reported_entries SET removed_at = $3
             WHERE source = $1 AND removed_at IS NULL AND NOT (address = ANY($2::text[]))
             RETURNING 1)
           SELECT count(*) AS n FROM gone`,
          [info.source, list, at],
        )
      ).rows,
    );
    const added = counts(
      (
        await tx.query(
          `WITH fresh AS (
             INSERT INTO reported_entries (source, address, first_seen, last_seen)
             SELECT $1, a, $3, $3 FROM unnest($2::text[]) AS a
             ON CONFLICT (source, address) DO NOTHING
             RETURNING 1)
           SELECT count(*) AS n FROM fresh`,
          [info.source, list, at],
        )
      ).rows,
    );
    // Still listed, or listed again: seen now, and blocking again if it had been dropped.
    await tx.query(
      `UPDATE reported_entries SET last_seen = $3, removed_at = NULL
       WHERE source = $1 AND address = ANY($2::text[])`,
      [info.source, list, at],
    );
    await tx.query(
      `UPDATE reported_sources SET fetched_at = $3, ok_at = $3, entries = $2, error = NULL
       WHERE source = $1`,
      [info.source, list.length, at],
    );
    return { added, removed, kept: list.length - added };
  });
}

/** A fetch that failed or was refused: the list stays as it was; the error is kept. */
export async function reportedFailed(
  sql: Sql,
  info: ReportedSourceInfo,
  error: string,
  at: Date = new Date(),
): Promise<void> {
  await upsertSource(sql, info);
  await sql.query("UPDATE reported_sources SET fetched_at = $3, error = $2 WHERE source = $1", [
    info.source,
    error.slice(0, 500),
    at,
  ]);
}

export async function reportedSources(q: Queryable): Promise<ReportedSourceState[]> {
  const rows = z
    .array(stateRow)
    .parse((await q.query("SELECT * FROM reported_sources ORDER BY source")).rows);
  return rows.map((r) => ({
    source: r.source,
    licence: r.licence,
    url: r.url,
    family: r.family,
    reasonCode: r.reason_code,
    confidence: r.confidence,
    fetchedAt: r.fetched_at,
    okAt: r.ok_at,
    entries: r.entries,
    error: r.error,
  }));
}

/** Every address a source lists now, for one family. */
export async function reportedEntries(q: Queryable, family: string): Promise<ReportedEntry[]> {
  const rows = z
    .array(z.object({ address: z.string(), source: z.string(), reason_code: z.string() }))
    .parse(
      (
        await q.query(
          `SELECT e.address, e.source, s.reason_code
           FROM reported_entries e JOIN reported_sources s USING (source)
           WHERE s.family = $1 AND e.removed_at IS NULL
           ORDER BY e.source, e.address`,
          [family],
        )
      ).rows,
    );
  return rows.map((r) => ({ address: r.address, source: r.source, reasonCode: r.reason_code }));
}
