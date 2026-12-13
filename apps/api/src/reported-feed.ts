import type {
  ReportedEntry,
  ReportedSourceInfo,
  ReportedSourceState,
  ReportedSync,
} from "@baret/store";
import { z } from "zod";

/**
 * Public lists of reported addresses that the API fetches into its store (TB.19, ADR-0025),
 * for lists whose licence does not allow committing them beside the lists in packages/chains.
 * Each instance keeps the current lists in memory, so a verdict never waits on the database;
 * the reported-list source reads them through `list()`.
 */
export interface FeedSource extends ReportedSourceInfo {
  /** The addresses in the body the URL answers. Entries that are not addresses are dropped. */
  parse(body: unknown): string[];
  /** Fewer than this is a broken or truncated answer: the list is not replaced. */
  minEntries: number;
}

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export const FEED_SOURCES: Record<string, FeedSource> = {
  // ScamSniffer's public blacklist (GPL-3.0): wallet drainers and phishing addresses reported
  // to and checked by ScamSniffer; published with a delay. Owner's decision of 2026-12-09:
  // fetched into the store, never committed.
  scamsniffer: {
    source: "scamsniffer",
    licence: "GPL-3.0",
    url: "https://raw.githubusercontent.com/scamsniffer/scam-database/main/blacklist/address.json",
    family: "evm",
    reasonCode: "SCAMSNIFFER_BLACKLIST",
    confidence: "high",
    parse: (body) =>
      z
        .array(z.unknown())
        .parse(body)
        .filter((a): a is string => typeof a === "string" && EVM_ADDRESS.test(a)),
    minEntries: 1000,
  },
};

export interface FeedStore {
  replaceReported(
    info: ReportedSourceInfo,
    addresses: readonly string[],
    at?: Date,
  ): Promise<ReportedSync | null>;
  reportedFailed(info: ReportedSourceInfo, error: string, at?: Date): Promise<void>;
  reportedSources(): Promise<ReportedSourceState[]>;
  reportedEntries(family: string): Promise<ReportedEntry[]>;
}

interface Log {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

export interface FeedOptions {
  /** How often a source is fetched again. */
  fetchEveryMs?: number;
  /** How often the lists are read again from the store (other instances may have fetched). */
  reloadEveryMs?: number;
  /** A list whose last good fetch is older than this is unavailable: verdicts fail closed. */
  maxAgeMs?: number;
  timeoutMs?: number;
  fetch?: typeof fetch;
  now?: () => number;
}

const HOUR = 3_600_000;

export class ReportedFeed {
  private readonly fetchEveryMs: number;
  private readonly reloadEveryMs: number;
  private readonly maxAgeMs: number;
  private readonly timeoutMs: number;
  private readonly fetcher: typeof fetch;
  private readonly now: () => number;
  private states = new Map<string, ReportedSourceState>();
  private entries = new Map<string, ReportedEntry[]>();
  /** Per family, the merged list last handed out, and the version it was built from. */
  private merged = new Map<string, { version: number; list: ReadonlyMap<string, string> }>();
  private version = 0;
  private timer: NodeJS.Timeout | null = null;
  private log: Log = { info: () => {}, warn: () => {} };

  constructor(
    private readonly store: FeedStore,
    private readonly sources: readonly FeedSource[],
    options: FeedOptions = {},
  ) {
    this.fetchEveryMs = options.fetchEveryMs ?? 6 * HOUR;
    this.reloadEveryMs = options.reloadEveryMs ?? HOUR / 2;
    this.maxAgeMs = options.maxAgeMs ?? 72 * HOUR;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.fetcher = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
  }

  /** The families some source covers; other families keep their fixed list alone. */
  covers(family: string): boolean {
    return this.sources.some((s) => s.family === family);
  }

  /**
   * The list the reported-list source reads for one family: the fixed list (packages/chains,
   * which wins on overlap) and every fetched list. Throws while a source of this family has
   * never been loaded or is older than `maxAgeMs`, so the verdict reports the source
   * unavailable instead of checking against less than it claims.
   */
  list(family: string, fixed: ReadonlyMap<string, string>): ReadonlyMap<string, string> {
    for (const s of this.sources.filter((x) => x.family === family)) {
      const okAt = this.states.get(s.source)?.okAt;
      if (!okAt) throw new Error(`reported list ${s.source} is not loaded`);
      if (this.now() - Date.parse(okAt) > this.maxAgeMs)
        throw new Error(`reported list ${s.source} is older than ${this.maxAgeMs / HOUR} hours`);
    }
    const cached = this.merged.get(family);
    if (cached?.version === this.version) return cached.list;
    const list = new Map<string, string>();
    for (const e of this.entries.get(family) ?? []) list.set(e.address, e.reasonCode);
    for (const [a, why] of fixed) list.set(a.toLowerCase(), why);
    this.merged.set(family, { version: this.version, list });
    return list;
  }

  /** Fetches the sources that are due, then reads the lists again. Never throws. */
  async tick(): Promise<void> {
    try {
      this.states = new Map((await this.store.reportedSources()).map((s) => [s.source, s]));
      for (const s of this.sources) {
        const fetchedAt = this.states.get(s.source)?.fetchedAt;
        if (!fetchedAt || this.now() - Date.parse(fetchedAt) >= this.fetchEveryMs)
          await this.fetchOne(s);
      }
      await this.reload();
    } catch (err) {
      this.log.warn({ err }, "reported lists not refreshed");
    }
  }

  private async fetchOne(s: FeedSource): Promise<void> {
    let addresses: string[];
    try {
      const res = await this.fetcher(s.url, {
        headers: { "user-agent": "baret-reported-feed/1" },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      addresses = s.parse(await res.json());
      if (addresses.length < s.minEntries)
        throw new Error(`too few addresses: ${addresses.length} < ${s.minEntries}`);
      // A list that suddenly halves is more likely broken than cleaned up.
      const before = this.states.get(s.source)?.entries ?? 0;
      if (addresses.length < before / 2)
        throw new Error(`list shrank from ${before} to ${addresses.length}`);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.log.warn({ source: s.source, error }, "reported list fetch refused");
      await this.store.reportedFailed(s, error, new Date(this.now()));
      return;
    }
    const sync = await this.store.replaceReported(s, addresses, new Date(this.now()));
    if (sync) this.log.info({ source: s.source, ...sync }, "reported list replaced");
  }

  private async reload(): Promise<void> {
    this.states = new Map((await this.store.reportedSources()).map((s) => [s.source, s]));
    const families = [...new Set(this.sources.map((s) => s.family))];
    const lists = await Promise.all(families.map((f) => this.store.reportedEntries(f)));
    // Only the sources this instance is configured for: one switched off stops blocking.
    const on = new Set(this.sources.map((s) => s.source));
    this.entries = new Map(
      families.map((f, i) => [f, (lists[i] ?? []).filter((e) => on.has(e.source))]),
    );
    this.version += 1;
  }

  /** Whether every source has a good list in memory. */
  get loaded(): boolean {
    return this.sources.every((s) => Boolean(this.states.get(s.source)?.okAt));
  }

  /**
   * One tick now, then one every `reloadEveryMs`; every minute while a list is missing (the
   * store not ready yet, the first fetch refused), because until then verdicts fail closed.
   */
  async start(log: Log): Promise<void> {
    this.log = log;
    this.stopped = false;
    await this.tick();
    this.schedule();
  }

  private stopped = false;

  private schedule(): void {
    if (this.stopped) return;
    this.timer = setTimeout(
      () => void this.tick().then(() => this.schedule()),
      this.loaded ? this.reloadEveryMs : Math.min(60_000, this.reloadEveryMs),
    );
    this.timer.unref();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
