import { ChainUnavailableError } from "@baret/core";
import {
  Address,
  Asset,
  Keypair,
  rpc,
  SignerKey,
  StrKey,
  type Transaction,
  xdr,
} from "@stellar/stellar-sdk";
import type { ContractEvent } from "./soroban.js";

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
  /** What each contract runs: the Stellar Asset Contract, Wasm, or null (no such contract). */
  contracts(ids: readonly string[]): Promise<Map<string, ContractKind | null>>;
  /** A simulation of a Soroban transaction. */
  simulate(tx: Transaction): Promise<Simulation>;
  /** Contract data entries, in the order asked; null: no such entry (or archived). */
  contractData(keys: readonly ContractDataKey[]): Promise<(xdr.ScVal | null)[]>;
}

export interface ContractDataKey {
  contract: string;
  key: xdr.ScVal;
  durability: "persistent" | "temporary";
}

export type ContractKind = "stellar-asset" | "wasm";

export interface Simulation {
  /** The host error, first line (`HostError: Error(Contract, #10)`); null: it ran. */
  error: string | null;
  /** Contract events of calls that succeeded, in order. */
  events: ContractEvent[];
  /** What the call returned; absent or null when it failed or returned nothing. */
  result?: xdr.ScVal | null;
}

export interface StellarAccount {
  id: string;
  /** Stroops. */
  balance: bigint;
  /**
   * The last sequence number the account used. A new account starts at its creation ledger
   * shifted 32 bits left and only ever counts up, so the high bits date it.
   */
  sequence: bigint;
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

/** Public nodes limit bursts: one more round after this pause, before the read fails. */
const RETRY_DELAY_MS = 400;

export class JsonStellarRpc implements StellarRpc {
  private readonly servers: readonly rpc.Server[];

  /**
   * `url` may be a list: the first is the chain's own endpoint, the others answer when the one
   * before is rate limited or down. Stellar RPC serves only the latest ledger, so another node
   * can be a ledger apart, as two calls to one node can.
   */
  constructor(
    url: string | readonly string[],
    private readonly timeoutMs: number,
    private readonly retryDelayMs: number = RETRY_DELAY_MS,
  ) {
    this.servers = (typeof url === "string" ? [url] : url).map(
      (u) => new rpc.Server(u, { allowHttp: u.startsWith("http://"), timeout: timeoutMs }),
    );
  }

  async passphrase(): Promise<string> {
    const n = await this.read("getNetwork", (s) => s.getNetwork());
    return n.passphrase;
  }

  async latestLedger(): Promise<number> {
    const l = await this.read("getLatestLedger", (s) => s.getLatestLedger());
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

  async contracts(ids: readonly string[]): Promise<Map<string, ContractKind | null>> {
    const out = new Map<string, ContractKind | null>();
    const byKey = new Map<string, string>();
    for (const id of new Set(ids)) {
      out.set(id, null);
      const key = xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({
          contract: new Address(id).toScAddress(),
          key: xdr.ScVal.scvLedgerKeyContractInstance(),
          durability: xdr.ContractDataDurability.persistent,
        }),
      );
      byKey.set(key.toXdr("base64"), id);
    }
    for (const entry of await this.entries([...byKey.keys()])) {
      const id = byKey.get(entry.key.toXdr("base64"));
      const val = entry.val;
      if (id === undefined || val.type !== "contractData") throw unexpected();
      const inst = val.contractData.val;
      if (inst.type !== "scvContractInstance") throw unexpected();
      out.set(
        id,
        inst.instance.executable.type === "contractExecutableStellarAsset"
          ? "stellar-asset"
          : "wasm",
      );
    }
    return out;
  }

  async simulate(tx: Transaction): Promise<Simulation> {
    const res = await this.read("simulateTransaction", (s) => s._simulateTransaction(tx));
    const events: ContractEvent[] = [];
    for (const raw of res.events ?? []) {
      const d = xdr.DiagnosticEvent.fromXdr(raw, "base64");
      const ev = d.event;
      if (!d.inSuccessfulContractCall || ev.type.name !== "contract" || !ev.contractId) continue;
      if (ev.body.type !== "v0") continue;
      events.push({
        contract: StrKey.encodeContract(Buffer.from(ev.contractId.value)),
        topics: [...ev.body.v0.topics],
        data: ev.body.v0.data,
      });
    }
    if (res.error)
      return { error: res.error.split("\n")[0]?.slice(0, 200) ?? "error", events, result: null };
    // The call touches archived state: it would fail until a restore runs first.
    if (res.restorePreamble) return { error: "archived_entries", events: [], result: null };
    const ret = res.results?.[0]?.xdr;
    return { error: null, events, result: ret ? xdr.ScVal.fromXdr(ret, "base64") : null };
  }

  async contractData(keys: readonly ContractDataKey[]): Promise<(xdr.ScVal | null)[]> {
    const encoded = keys.map((k) =>
      xdr.LedgerKey.contractData(
        new xdr.LedgerKeyContractData({
          contract: new Address(k.contract).toScAddress(),
          key: k.key,
          durability:
            k.durability === "temporary"
              ? xdr.ContractDataDurability.temporary
              : xdr.ContractDataDurability.persistent,
        }),
      ).toXdr("base64"),
    );
    const found = new Map<string, xdr.ScVal>();
    for (const entry of await this.entries([...new Set(encoded)])) {
      const val = entry.val;
      if (val.type !== "contractData") throw unexpected();
      found.set(entry.key.toXdr("base64"), val.contractData.val);
    }
    return encoded.map((k) => found.get(k) ?? null);
  }

  private async entries(keys: string[]): Promise<rpc.Api.LedgerEntryResult[]> {
    const out: rpc.Api.LedgerEntryResult[] = [];
    for (let i = 0; i < keys.length; i += MAX_KEYS) {
      const chunk = keys.slice(i, i + MAX_KEYS).map((k) => xdr.LedgerKey.fromXdr(k, "base64"));
      const res = await this.read("getLedgerEntries", (s) => s.getLedgerEntries(...chunk));
      out.push(...res.entries);
    }
    return out;
  }

  /** One read, from the first node that answers. All of it stays within one timeout. */
  private async read<T>(method: string, call: (server: rpc.Server) => Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const attempts = async (): Promise<T> => {
      let last: unknown;
      for (const [i, server] of [...this.servers, ...this.servers].entries()) {
        if (i === this.servers.length) await new Promise((r) => setTimeout(r, this.retryDelayMs));
        try {
          return await call(server);
        } catch (err) {
          last = err;
        }
      }
      throw last;
    };
    try {
      return await Promise.race([
        attempts(),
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
    sequence: BigInt(e.seqNum),
    reserve: BigInt(2 + subentries + sponsoring - sponsored) * BASE_RESERVE,
    sellingLiabilities: selling,
    subentries,
    masterWeight: th[0] ?? 0,
    thresholds: { low: th[1] ?? 0, medium: th[2] ?? 0, high: th[3] ?? 0 },
    signers: e.signers.map((s) => ({ key: SignerKey.encodeSignerKey(s.key), weight: s.weight })),
  };
}
