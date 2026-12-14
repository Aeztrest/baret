import { ChainUnavailableError } from "@baret/core";
import { Asset, Keypair, rpc, SignerKey, xdr } from "@stellar/stellar-sdk";

/**
 * The reads a Stellar check needs, over Stellar RPC only (no Horizon): one endpoint per
 * network, like every other family's CHAIN_<slug>_RPC_URL. Stellar RPC serves the latest
 * ledger only, so every read reports the ledger it was answered at; the pipeline pins to
 * the first and refuses answers from far after it.
 *
 * A failed or malformed read throws ChainUnavailableError (503), never a guess.
 */
export interface StellarRpc {
  /** The network passphrase the node serves. */
  passphrase(): Promise<string>;
  /** The latest closed ledger. */
  latestLedger(): Promise<number>;
  /** Accounts by G… id; null: the account does not exist. */
  accounts(ids: readonly string[]): Promise<Map<string, StellarAccount | null>>;
  /** Trustlines by `${account} ${CODE:ISSUER}`; null: the account does not trust the asset. */
  trustlines(
    lines: readonly { account: string; asset: string }[],
  ): Promise<Map<string, StellarTrustline | null>>;
}

export interface StellarAccount {
  id: string;
  /** Stroops. */
  balance: bigint;
  /** Stroops the account must keep: (2 + subentries + sponsoring − sponsored) × base reserve. */
  reserve: bigint;
  /** Stroops promised to open sell offers. */
  sellingLiabilities: bigint;
  subentries: number;
  masterWeight: number;
  thresholds: { low: number; medium: number; high: number };
  /** Every signer other than the master key, as strkeys. */
  signers: { key: string; weight: number }[];
}

export interface StellarTrustline {
  /** Base units (7 decimals). */
  balance: bigint;
  limit: bigint;
  sellingLiabilities: bigint;
  authorized: boolean;
}

/**
 * The base reserve is a network setting (0.5 XLM on pubnet and testnet since protocol 10,
 * changed only by a validator vote). Read from the ledger header it would need another
 * round trip on every check; a change would show as failed preflights in the benchmark.
 */
export const BASE_RESERVE = 5_000_000n;

/** getLedgerEntries takes at most 200 keys a call. */
const MAX_KEYS = 200;

export const trustlineKey = (account: string, asset: string) => `${account} ${asset}`;

/** `native` or `CODE:ISSUER` → the SDK asset. */
export function toAsset(asset: string): Asset {
  if (asset === "native") return Asset.native();
  const [code, issuer] = asset.split(":");
  return new Asset(code ?? "", issuer);
}

export class JsonStellarRpc implements StellarRpc {
  private readonly server: rpc.Server;

  constructor(
    url: string,
    private readonly timeoutMs: number,
  ) {
    this.server = new rpc.Server(url, { allowHttp: url.startsWith("http://"), timeout: timeoutMs });
  }

  async passphrase(): Promise<string> {
    const n = await this.read("getNetwork", () => this.server.getNetwork());
    return n.passphrase;
  }

  async latestLedger(): Promise<number> {
    const l = await this.read("getLatestLedger", () => this.server.getLatestLedger());
    return l.sequence;
  }

  async accounts(ids: readonly string[]): Promise<Map<string, StellarAccount | null>> {
    const out = new Map<string, StellarAccount | null>();
    const byKey = new Map<string, string>();
    for (const id of new Set(ids)) {
      out.set(id, null);
      const key = xdr.LedgerKey.account(
        new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(id).xdrAccountId() }),
      );
      byKey.set(key.toXdr("base64"), id);
    }
    for (const entry of await this.entries([...byKey.keys()])) {
      const id = byKey.get(entry.key.toXdr("base64"));
      const val = entry.val;
      if (id === undefined || val.type !== "account") throw unexpected();
      out.set(id, parseAccount(id, val.account));
    }
    return out;
  }

  async trustlines(
    lines: readonly { account: string; asset: string }[],
  ): Promise<Map<string, StellarTrustline | null>> {
    const out = new Map<string, StellarTrustline | null>();
    const byKey = new Map<string, string>();
    for (const l of lines) {
      const name = trustlineKey(l.account, l.asset);
      if (out.has(name)) continue;
      out.set(name, null);
      const key = xdr.LedgerKey.trustline(
        new xdr.LedgerKeyTrustLine({
          accountId: Keypair.fromPublicKey(l.account).xdrAccountId(),
          asset: toAsset(l.asset).toTrustLineXDRObject(),
        }),
      );
      byKey.set(key.toXdr("base64"), name);
    }
    for (const entry of await this.entries([...byKey.keys()])) {
      const name = byKey.get(entry.key.toXdr("base64"));
      const val = entry.val;
      if (name === undefined || val.type !== "trustline") throw unexpected();
      const t = val.trustLine;
      out.set(name, {
        balance: t.balance,
        limit: t.limit,
        sellingLiabilities: t.ext.type === "v1" ? t.ext.v1.liabilities.selling : 0n,
        authorized: (t.flags & 1) === 1,
      });
    }
    return out;
  }

  private async entries(keys: string[]): Promise<rpc.Api.LedgerEntryResult[]> {
    const out: rpc.Api.LedgerEntryResult[] = [];
    for (let i = 0; i < keys.length; i += MAX_KEYS) {
      const chunk = keys.slice(i, i + MAX_KEYS).map((k) => xdr.LedgerKey.fromXdr(k, "base64"));
      const res = await this.read("getLedgerEntries", () => this.server.getLedgerEntries(...chunk));
      out.push(...res.entries);
    }
    return out;
  }

  private async read<T>(method: string, call: () => Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        call(),
        new Promise<T>((_, reject) => {
          timer = setTimeout(() => reject(new Error("timed out")), this.timeoutMs);
        }),
      ]);
    } catch (err) {
      // The URL can carry a provider token: the message names the method, never the URL.
      throw new ChainUnavailableError(`stellar rpc ${method} failed`, { cause: err });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

function unexpected(): ChainUnavailableError {
  return new ChainUnavailableError("stellar rpc returned an entry that was not asked for");
}

export function parseAccount(id: string, e: xdr.AccountEntry): StellarAccount {
  const th = e.thresholds.value;
  let selling = 0n;
  let sponsoring = 0;
  let sponsored = 0;
  if (e.ext.type === "v1") {
    const v1 = e.ext.v1;
    selling = v1.liabilities.selling;
    if (v1.ext.type === "v2") {
      sponsoring = v1.ext.v2.numSponsoring;
      sponsored = v1.ext.v2.numSponsored;
    }
  }
  const subentries = e.numSubEntries;
  return {
    id,
    balance: e.balance,
    reserve: BigInt(2 + subentries + sponsoring - sponsored) * BASE_RESERVE,
    sellingLiabilities: selling,
    subentries,
    masterWeight: th[0] ?? 0,
    thresholds: { low: th[1] ?? 0, medium: th[2] ?? 0, high: th[3] ?? 0 },
    signers: e.signers.map((s) => ({ key: SignerKey.encodeSignerKey(s.key), weight: s.weight })),
  };
}
