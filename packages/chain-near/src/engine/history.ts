import { z } from "zod";

/**
 * Counterparty history for the NEAR detectors (TN.14): how old an account is, how much it
 * has done, and whether the signer has dealt with it before. NEAR RPC keeps no index of
 * an account's transactions, so this reads FastNEAR's transactions API, which lists the
 * transactions that touched an account (as signer, receiver or receipt) with timestamps.
 *
 * Every failure throws HistoryUnavailableError; the pipeline turns it into a Caution
 * (COUNTERPARTY_HISTORY_UNAVAILABLE), never into a pass.
 */

export interface AccountHistory {
  /** Transactions that touched the account; 0: it has never been used. */
  transactions: number;
  /** When the first of them landed (ms since epoch); null when there is none. */
  firstSeenMs: number | null;
}

export interface NearHistory {
  account(accountId: string): Promise<AccountHistory>;
  /**
   * Whether one transaction touched both accounts (a payment, a call, a receipt between
   * them). Reads at most `HISTORY_SCAN_LIMIT` of the busier account's latest transactions:
   * past that it answers from what it read, which can only miss an old contact (a Caution,
   * never a pass).
   */
  dealtWith(a: string, b: string): Promise<boolean>;
  /**
   * Accounts the signer paid in its latest `PAYEE_SCAN` transactions (a NEAR transfer, or the
   * receiver a token transfer names), for the look-alike check.
   */
  pastPayees(signer: string): Promise<string[]>;
}

/** The FastNEAR transactions API per network. Mainnet and testnet only. */
export const NEAR_HISTORY_API: Record<string, string> = {
  "near:testnet": "https://tx.test.fastnear.com",
  "near:mainnet": "https://tx.main.fastnear.com",
};

const PAGE = 200;
/** Transactions read per account at most (5 pages): an analysis must answer in seconds. */
export const HISTORY_SCAN_LIMIT = 1000;

/** Transactions read to find past payees: the API answers at most 20 in one call. */
export const PAYEE_SCAN = 60;
const TX_PAGE = 20;

const txAnswer = z.object({
  transactions: z.array(
    z.object({
      transaction: z.object({
        signer_id: z.string(),
        receiver_id: z.string(),
        actions: z.array(z.unknown()),
      }),
    }),
  ),
});
const transferAction = z.object({ Transfer: z.object({ deposit: z.string() }) });
const callAction = z.object({
  FunctionCall: z.object({ method_name: z.string(), args: z.string() }),
});
const PAYING_CALLS = new Set(["ft_transfer", "ft_transfer_call"]);

export class HistoryUnavailableError extends Error {
  constructor(detail: string) {
    super(`NEAR history unavailable: ${detail}`);
    this.name = "HistoryUnavailableError";
  }
}

interface Page {
  account_txs: { transaction_hash: string; tx_block_timestamp: string }[];
  /** Only on a first page: a page read with `resume_token` leaves it out (seen 2026-12-03). */
  txs_count?: number;
  resume_token?: string;
}

/** The free API refills in a second or two after a burst: pauses before the next tries. */
const RETRY_DELAYS_MS = [700, 1500] as const;
/** How long an answer about an account is reused: an agent often checks twice in a row. */
const REUSE_MS = 60_000;
const REUSE_MAX = 500;

export class FastNearHistory implements NearHistory {
  private readonly recent = new Map<string, { at: number; answer: Promise<unknown> }>();

  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs: number,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly retryDelaysMs: readonly number[] = RETRY_DELAYS_MS,
  ) {}

  /** A read made in the last minute is not made again; one that failed is not kept. */
  private reuse<T>(key: string, read: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const hit = this.recent.get(key);
    if (hit && now - hit.at < REUSE_MS) return hit.answer as Promise<T>;
    const answer = read();
    this.recent.delete(key);
    this.recent.set(key, { at: now, answer });
    answer.catch(() => {
      if (this.recent.get(key)?.answer === answer) this.recent.delete(key);
    });
    const oldest = this.recent.keys().next().value;
    if (this.recent.size > REUSE_MAX && oldest !== undefined) this.recent.delete(oldest);
    return answer;
  }

  private async post(path: string, body: Record<string, unknown>): Promise<unknown> {
    let last = "";
    for (const wait of [0, ...this.retryDelaysMs]) {
      if (wait > 0) await new Promise((r) => setTimeout(r, wait * (0.8 + Math.random() * 0.4)));
      let res: Response;
      try {
        res = await this.fetchImpl(`${this.baseUrl}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (e) {
        throw new HistoryUnavailableError((e as Error).message);
      }
      if (res.ok) return res.json().catch(() => null);
      last = `HTTP ${res.status}`;
      if (res.status !== 429 && res.status < 500) break;
    }
    throw new HistoryUnavailableError(last);
  }

  private async page(body: Record<string, unknown>): Promise<Page> {
    const p = (await this.post("/v0/account", body)) as Page | null;
    if (
      !p ||
      !Array.isArray(p.account_txs) ||
      (p.txs_count !== undefined && typeof p.txs_count !== "number")
    )
      throw new HistoryUnavailableError("unexpected answer");
    return p;
  }

  account(accountId: string): Promise<AccountHistory> {
    return this.reuse(`account ${accountId}`, () => this.readAccount(accountId));
  }

  private async readAccount(accountId: string): Promise<AccountHistory> {
    // Oldest first: the first transaction that touched an account is the one that made it.
    const p = await this.page({ account_id: accountId, desc: false, limit: 1 });
    const first = p.account_txs[0];
    if (p.txs_count === undefined) throw new HistoryUnavailableError("no transaction count");
    return {
      transactions: p.txs_count,
      firstSeenMs: first ? nsToMs(first.tx_block_timestamp) : null,
    };
  }

  /** The latest transaction hashes of an account, up to HISTORY_SCAN_LIMIT. */
  private hashes(accountId: string): Promise<Set<string>> {
    return this.reuse(`hashes ${accountId}`, () => this.readHashes(accountId));
  }

  private async readHashes(accountId: string): Promise<Set<string>> {
    const hashes = new Set<string>();
    let token: string | undefined;
    do {
      const p = await this.page({
        account_id: accountId,
        desc: true,
        limit: PAGE,
        ...(token ? { resume_token: token } : {}),
      });
      for (const t of p.account_txs) hashes.add(t.transaction_hash);
      token = p.account_txs.length === PAGE ? p.resume_token : undefined;
    } while (token && hashes.size < HISTORY_SCAN_LIMIT);
    return hashes;
  }

  async dealtWith(a: string, b: string): Promise<boolean> {
    const [x, y] = await Promise.all([this.hashes(a), this.hashes(b)]);
    for (const h of x) if (y.has(h)) return true;
    return false;
  }

  pastPayees(signer: string): Promise<string[]> {
    return this.reuse(`payees ${signer}`, () => this.readPayees(signer));
  }

  private async readPayees(signer: string): Promise<string[]> {
    const p = await this.page({
      account_id: signer,
      is_signer: true,
      desc: true,
      limit: PAYEE_SCAN,
    });
    const hashes = [...new Set(p.account_txs.map((t) => t.transaction_hash))];
    const pages: string[][] = [];
    for (let i = 0; i < hashes.length; i += TX_PAGE) pages.push(hashes.slice(i, i + TX_PAGE));
    const answers = await Promise.all(
      pages.map(async (tx_hashes) => {
        const got = txAnswer.safeParse(await this.post("/v0/transactions", { tx_hashes }));
        if (!got.success) throw new HistoryUnavailableError("unexpected answer");
        return got.data.transactions;
      }),
    );
    const paid = answers
      .flat()
      .filter((t) => t.transaction.signer_id === signer)
      .flatMap((t) => paidBy(t.transaction));
    return [...new Set(paid)].filter((x) => x !== signer);
  }
}

/** Who one transaction's actions pay. */
function paidBy(tx: { receiver_id: string; actions: unknown[] }): string[] {
  const out: string[] = [];
  for (const raw of tx.actions) {
    if (transferAction.safeParse(raw).success) out.push(tx.receiver_id);
    const call = callAction.safeParse(raw).data?.FunctionCall;
    if (!call || !PAYING_CALLS.has(call.method_name)) continue;
    try {
      const args = JSON.parse(atob(call.args)) as { receiver_id?: unknown };
      if (typeof args.receiver_id === "string") out.push(args.receiver_id);
    } catch {
      // Arguments that are not JSON name no payee.
    }
  }
  return out;
}

/** FastNEAR timestamps are nanoseconds as a decimal string. */
function nsToMs(ns: string): number | null {
  return /^\d+$/.test(ns) ? Number(BigInt(ns) / 1_000_000n) : null;
}
