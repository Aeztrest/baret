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

interface LedgerFile {
  version: 1;
  accounts: Record<string, SpendRecord[]>;
}

export function defaultLedgerPath(env: NodeJS.ProcessEnv): string {
  return env.BARET_SPEND_LEDGER ?? join(homedir(), ".baret", "spend.json");
}

export class SpendLedger {
  constructor(readonly path: string) {}

  /** The account's payments of the 24 hours before `now`. */
  async history(account: string, now: number): Promise<SpendRecord[]> {
    const file = await this.read();
    return (file.accounts[account] ?? []).filter((r) => r.timestamp > now - DAY);
  }

  async add(account: string, record: SpendRecord): Promise<void> {
    await this.update(account, (rows) => [...rows, record], record.timestamp);
  }

  /** Takes back one record added for a payment the server refused. */
  async remove(account: string, record: SpendRecord): Promise<void> {
    await this.update(
      account,
      (rows) => {
        const i = rows.findIndex(
          (r) =>
            r.asset === record.asset &&
            r.amount === record.amount &&
            r.timestamp === record.timestamp,
        );
        return i < 0 ? rows : [...rows.slice(0, i), ...rows.slice(i + 1)];
      },
      record.timestamp,
    );
  }

  private async update(
    account: string,
    change: (rows: SpendRecord[]) => SpendRecord[],
    now: number,
  ): Promise<void> {
    const file = await this.read();
    // Older than a day no cap reads it.
    const rows = change(file.accounts[account] ?? []).filter((r) => r.timestamp > now - DAY);
    file.accounts[account] = rows;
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
            Number.isInteger(r.timestamp),
        );
      if (!ok) throw new Error(`${this.path} holds a record that is not a payment`);
    }
    return file as LedgerFile;
  }
}
