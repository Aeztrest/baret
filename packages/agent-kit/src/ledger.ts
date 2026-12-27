import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { SpendRecord } from "@baret/guard";

/**
 * The CLI's record of what each agent account paid over x402, so the hourly and daily
 * caps see every payment, not only the ones of one run. A JSON file (default
 * `~/.baret/spend.json`, `BARET_SPEND_LEDGER`), readable by its owner only.
 *
 * A payment is written before it is sent and taken back only if the server refused it,
 * so a crash in between counts it rather than forgets it. A file that cannot be read is
 * an error, never an empty history: counting from zero would let the agent past its caps.
 */

const DAY = 86_400;

/** A payment as the ledger keeps it: with its `payment-identifier`, when it has one. */
export interface LedgerRecord extends SpendRecord {
  paymentId?: string;
}

/**
 * What came back for a payment (TB.24d-1): what the chain said of the settlement and the
 * seller's signed receipt, kept as proof of what was paid for.
 */
export interface PaymentProof {
  paymentId: string;
  url: string;
  network: string;
  payTo: string;
  asset: string;
  /** Counted against the caps, in base units. */
  amount: string;
  /** Unix seconds. */
  timestamp: number;
  /** The settlement transaction the seller named; null: none. */
  transaction: string | null;
  /** `confirmed`, `pending`, `mismatch`, `unavailable`; null: not read. */
  settlement: string | null;
  /** What the receipt claimed, when above the amount signed. */
  overclaimed: string | null;
  signedReceipt: { check: string; raw: unknown } | null;
}

interface LedgerFile {
  version: 1;
  accounts: Record<string, LedgerRecord[]>;
  /**
   * Whom each account paid at each site, by `<network> <origin>` (TB.24c). Kept beyond the
   * day the caps read: a payee change months later is still a change.
   */
  payees?: Record<string, Record<string, string[]>>;
  /** What came back for each payment, newest last. Kept beyond the day the caps read. */
  proofs?: Record<string, PaymentProof[]>;
}

/** The most proofs kept per account. */
const PROOFS_PER_ACCOUNT = 1000;

/** The most payees kept per site, newest last. */
const PAYEES_PER_SITE = 100;

export function defaultLedgerPath(env: NodeJS.ProcessEnv): string {
  return env.BARET_SPEND_LEDGER ?? join(homedir(), ".baret", "spend.json");
}

export class SpendLedger {
  constructor(readonly path: string) {}

  /** The account's payments of the 24 hours before `now`, as Baret reads them. */
  async history(account: string, now: number): Promise<SpendRecord[]> {
    const file = await this.read();
    return (file.accounts[account] ?? [])
      .filter((r) => r.timestamp > now - DAY)
      .map(({ asset, amount, timestamp }) => ({ asset, amount, timestamp }));
  }

  /**
   * Counts a payment. A retry with the id of a payment already counted is the same
   * payment: it is not counted twice. Returns whether it was added.
   */
  async add(account: string, record: LedgerRecord): Promise<boolean> {
    let added = false;
    await this.update(
      account,
      (rows) => {
        if (record.paymentId && rows.some((r) => r.paymentId === record.paymentId)) return rows;
        added = true;
        return [...rows, record];
      },
      record.timestamp,
    );
    return added;
  }

  /** Takes back one record added for a payment the server refused. */
  async remove(account: string, record: LedgerRecord): Promise<void> {
    await this.update(
      account,
      (rows) => {
        const i = rows.findIndex(
          (r) =>
            r.asset === record.asset &&
            r.amount === record.amount &&
            r.timestamp === record.timestamp &&
            r.paymentId === record.paymentId,
        );
        return i < 0 ? rows : [...rows.slice(0, i), ...rows.slice(i + 1)];
      },
      record.timestamp,
    );
  }

  /** The accounts `account` paid at `origin` on `network` before. */
  async payees(account: string, network: string, origin: string): Promise<string[]> {
    const file = await this.read();
    return file.payees?.[account]?.[`${network} ${origin}`] ?? [];
  }

  /** Remembers that `account` paid `payTo` at `origin` on `network`. */
  async addPayee(account: string, network: string, origin: string, payTo: string): Promise<void> {
    const file = await this.read();
    file.payees ??= {};
    const sites = file.payees[account] ?? {};
    const key = `${network} ${origin}`;
    const known = (sites[key] ?? []).filter((p) => p.toLowerCase() !== payTo.toLowerCase());
    sites[key] = [...known, payTo].slice(-PAYEES_PER_SITE);
    file.payees[account] = sites;
    await this.write(file);
  }

  /** What came back for `account`'s payments, newest last. */
  async proofs(account: string): Promise<PaymentProof[]> {
    return (await this.read()).proofs?.[account] ?? [];
  }

  /** Keeps what came back for a payment; a retry of it (same id) replaces the entry. */
  async addProof(account: string, proof: PaymentProof): Promise<void> {
    const file = await this.read();
    file.proofs ??= {};
    const others = (file.proofs[account] ?? []).filter((p) => p.paymentId !== proof.paymentId);
    file.proofs[account] = [...others, proof].slice(-PROOFS_PER_ACCOUNT);
    await this.write(file);
  }

  private async update(
    account: string,
    change: (rows: LedgerRecord[]) => LedgerRecord[],
    now: number,
  ): Promise<void> {
    const file = await this.read();
    // Older than a day no cap reads it.
    const rows = change(file.accounts[account] ?? []).filter((r) => r.timestamp > now - DAY);
    file.accounts[account] = rows;
    await this.write(file);
  }

  private async write(file: LedgerFile): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    const tmp = `${this.path}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
    await rename(tmp, this.path);
  }

  private async read(): Promise<LedgerFile> {
    let text: string;
    try {
      text = await readFile(this.path, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, accounts: {} };
      throw err;
    }
    const file = JSON.parse(text) as Partial<LedgerFile>;
    if (file.version !== 1 || typeof file.accounts !== "object" || file.accounts === null) {
      throw new Error(`${this.path} is not a Baret spend ledger`);
    }
    for (const rows of Object.values(file.accounts)) {
      const ok =
        Array.isArray(rows) &&
        rows.every(
          (r) =>
            typeof r?.asset === "string" &&
            typeof r.amount === "string" &&
            /^\d+$/.test(r.amount) &&
            Number.isInteger(r.timestamp) &&
            (r.paymentId === undefined || typeof r.paymentId === "string"),
        );
      if (!ok) throw new Error(`${this.path} holds a record that is not a payment`);
    }
    const payees = file.payees ?? {};
    const sitesOk =
      typeof payees === "object" &&
      payees !== null &&
      Object.values(payees).every(
        (sites) =>
          typeof sites === "object" &&
          sites !== null &&
          Object.values(sites).every(
            (list) => Array.isArray(list) && list.every((p) => typeof p === "string"),
          ),
      );
    if (!sitesOk) throw new Error(`${this.path} holds a payee list that is not one`);
    const proofs = file.proofs ?? {};
    const proofsOk =
      typeof proofs === "object" &&
      proofs !== null &&
      Object.values(proofs).every(
        (list) => Array.isArray(list) && list.every((p) => typeof p?.paymentId === "string"),
      );
    if (!proofsOk) throw new Error(`${this.path} holds a payment proof that is not one`);
    return file as LedgerFile;
  }
}
