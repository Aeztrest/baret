import type {
  ApiKeyOwner,
  CheckLogEntry,
  LedgerEntry,
  LedgerView,
  LookupRoute,
  LookupRow,
  RecordOutcome,
  Reputation,
  Store,
  UsageRow,
} from "@baret/store";
import { MigrationError } from "@baret/store";

/** Thrown for any store call while the store is not ready; callers answer 503 or skip. */
export class StoreNotReadyError extends Error {
  override name = "StoreNotReadyError";
}

type Inner = Pick<
  Store,
  | "migrate"
  | "ping"
  | "findApiKey"
  | "countCheck"
  | "usageOf"
  | "countLookup"
  | "lookupsOf"
  | "logCheck"
  | "monthUsage"
  | "quotaUsage"
  | "reputationOf"
  | "ledgerView"
  | "recordPayment"
  | "keyPolicy"
  | "approvalUsable"
  | "consumeApproval"
>;

interface Log {
  info(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

/**
 * The API starts with or without its database (ADR-0017). The store is "ready" only once its
 * migrations have run: before that every call throws StoreNotReadyError, so managed keys are
 * answered 503 (never let through), usage and the check log are skipped, and everything that
 * does not need the store keeps serving. Migrations are retried in the background until they
 * pass; a schema the code does not know (MigrationError) is not retried, because waiting will
 * not fix it.
 */
export class StoreGate {
  private ready = false;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private log: Log = { info: () => {}, error: () => {} };

  constructor(
    private readonly store: Inner,
    private readonly retryMs = 30_000,
  ) {}

  get isReady(): boolean {
    return this.ready;
  }

  /** One attempt now; on failure, keeps trying every `retryMs` until it passes or `stop`. */
  async start(log: Log): Promise<void> {
    this.log = log;
    await this.attempt();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private async attempt(): Promise<void> {
    try {
      const migrated = await this.store.migrate();
      this.ready = true;
      this.log.info({ migrated }, "store ready");
    } catch (err) {
      if (err instanceof MigrationError) {
        this.log.error({ err }, "store schema does not match this code: store stays off");
        return;
      }
      this.log.error({ err, retryInMs: this.retryMs }, "store unreachable: serving without it");
      if (!this.stopped) {
        this.timer = setTimeout(() => void this.attempt(), this.retryMs);
        this.timer.unref();
      }
    }
  }

  private inner(): Inner {
    if (!this.ready) throw new StoreNotReadyError("the store is not ready");
    return this.store;
  }

  async ping(): Promise<boolean> {
    return this.ready && (await this.store.ping());
  }

  findApiKey(key: string): Promise<ApiKeyOwner | null> {
    return Promise.resolve().then(() => this.inner().findApiKey(key));
  }

  countCheck(
    keyId: string,
    chain: string,
    at?: Date,
    decision?: "safe" | "caution" | "blocked",
  ): Promise<void> {
    return Promise.resolve().then(() => this.inner().countCheck(keyId, chain, at, decision));
  }

  usageOf(keyId: string, days: number): Promise<UsageRow[]> {
    return Promise.resolve().then(() => this.inner().usageOf(keyId, days));
  }

  countLookup(keyId: string, route: LookupRoute): Promise<void> {
    return Promise.resolve().then(() => this.inner().countLookup(keyId, route));
  }

  lookupsOf(keyId: string, days: number): Promise<LookupRow[]> {
    return Promise.resolve().then(() => this.inner().lookupsOf(keyId, days));
  }

  quotaUsage(keyId: string): Promise<number> {
    return Promise.resolve().then(() => this.inner().quotaUsage(keyId));
  }

  monthUsage(keyId: string): Promise<number> {
    return Promise.resolve().then(() => this.inner().monthUsage(keyId));
  }

  reputationOf(chain: string, address: string): Promise<Reputation> {
    return Promise.resolve().then(() => this.inner().reputationOf(chain, address));
  }

  ledgerView(
    keyId: string,
    payee: { chain: string; payTo: string; origin: string },
  ): Promise<LedgerView> {
    return Promise.resolve().then(() => this.inner().ledgerView(keyId, payee));
  }

  recordPayment(entry: LedgerEntry, seen?: string): Promise<RecordOutcome> {
    return Promise.resolve().then(() => this.inner().recordPayment(entry, seen));
  }

  approvalUsable(keyId: string, id: string, termsHash: string): Promise<boolean> {
    return Promise.resolve().then(() => this.inner().approvalUsable(keyId, id, termsHash));
  }

  consumeApproval(keyId: string, id: string, termsHash: string): Promise<boolean> {
    return Promise.resolve().then(() => this.inner().consumeApproval(keyId, id, termsHash));
  }

  keyPolicy(keyId: string, chain: string): Promise<unknown> {
    return Promise.resolve().then(() => this.inner().keyPolicy(keyId, chain));
  }

  /**
   * The whole store behind the gate: every method throws StoreNotReadyError until the store
   * is ready. For callers that use many methods (the account routes, ADR-0018).
   */
  guarded<T extends object>(): T {
    return new Proxy({} as T, {
      get:
        (_target, method) =>
        (...args: unknown[]) =>
          Promise.resolve().then(() => {
            const inner = this.inner() as unknown as Record<
              PropertyKey,
              (...a: unknown[]) => unknown
            >;
            const fn = inner[method];
            if (typeof fn !== "function") throw new TypeError(`store has no ${String(method)}`);
            return fn.apply(inner, args);
          }),
    });
  }

  logCheck(entry: CheckLogEntry): Promise<void> {
    return Promise.resolve().then(() => this.inner().logCheck(entry));
  }
}
