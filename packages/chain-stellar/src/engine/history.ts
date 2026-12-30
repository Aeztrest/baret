import { z } from "zod";

/**
 * Who a Stellar account paid lately, for the address-poisoning check. Stellar RPC keeps no
 * index of an account's payments, so this reads Horizon, Stellar's public index: the latest
 * payments of the user, one page. Every failure throws; the pipeline turns it into a Caution
 * (COUNTERPARTY_HISTORY_UNAVAILABLE), never into a pass.
 */
export interface StellarPayments {
  /** Accounts the user sent something to. */
  pastPayees: string[];
  /** Accounts that sent to the user and were never paid: where a copy is planted. */
  marks: string[];
}

export interface StellarHistory {
  payments(account: string): Promise<StellarPayments>;
}

/** Horizon per network, run by the Stellar Development Foundation; no key. */
export const STELLAR_HISTORY_API: Record<string, string> = {
  "stellar:pubnet": "https://horizon.stellar.org",
  "stellar:testnet": "https://horizon-testnet.stellar.org",
};

/** Horizon's largest page. */
const PAGE = 200;

const leg = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  amount: z.string(),
});
const record = z.object({
  type: z.string(),
  from: z.string().optional(),
  to: z.string().optional(),
  amount: z.string().optional(),
  /** create_account */
  funder: z.string().optional(),
  account: z.string().optional(),
  starting_balance: z.string().optional(),
  /** account_merge */
  into: z.string().optional(),
  /** invoke_host_function: the token movements of the call. */
  asset_balance_changes: z.array(leg).nullish(),
});
const page = z.object({ _embedded: z.object({ records: z.array(record) }) });

type Leg = { from: string | undefined; to: string | undefined; paid: boolean };

function legs(r: z.infer<typeof record>): Leg[] {
  const paid = (amount: string | undefined) => Number(amount ?? "0") > 0;
  switch (r.type) {
    case "create_account":
      return [{ from: r.funder, to: r.account, paid: true }];
    case "account_merge":
      return [{ from: r.account, to: r.into, paid: true }];
    case "invoke_host_function":
      return (r.asset_balance_changes ?? []).map((c) => ({
        from: c.from,
        to: c.to,
        paid: paid(c.amount),
      }));
    default:
      return [{ from: r.from, to: r.to, paid: paid(r.amount) }];
  }
}

export class HorizonHistory implements StellarHistory {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs: number,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async payments(account: string): Promise<StellarPayments> {
    const res = await this.fetchImpl(
      `${this.baseUrl}/accounts/${account}/payments?order=desc&limit=${PAGE}`,
      { signal: AbortSignal.timeout(this.timeoutMs) },
    );
    // Horizon has no such account: it never paid anyone.
    if (res.status === 404) return { pastPayees: [], marks: [] };
    if (!res.ok) throw new Error(`Horizon answered HTTP ${res.status}`);
    const { _embedded } = page.parse(await res.json());
    const paid = new Set<string>();
    const senders = new Set<string>();
    for (const l of _embedded.records.flatMap(legs)) {
      if (l.from === account && l.to && l.to !== account) (l.paid ? paid : senders).add(l.to);
      if (l.to === account && l.from && l.from !== account) senders.add(l.from);
    }
    return { pastPayees: [...paid], marks: [...senders].filter((s) => !paid.has(s)) };
  }
}
