import type {
  AdapterInput,
  AdapterResult,
  BalanceChange,
  ChainConfig,
  FindingDraft,
  SourceStatus,
} from "@baret/core";
import { InvalidRequestError, parseCaip10, parseCaip19 } from "@baret/core";
import { type Asset, extractBaseAddress, type OperationRecord, StrKey } from "@stellar/stellar-sdk";
import { decodeEnvelope } from "./decode.js";
import type { StellarRequest } from "./request.js";
import {
  type StellarAccount,
  type StellarRpc,
  type StellarTrustline,
  trustlineKey,
} from "./rpc.js";

/**
 * One Stellar analysis (Phase 1 shape, D9): decode the envelope, read every account and
 * trustline it touches at one ledger, replay the classic operations against that state
 * (the preflight: would it fail on chain, and what would it move), the Stellar detectors
 * and the policy rules, handed to the engine as finding drafts.
 *
 * Classic operations are replayed here; Soroban (`invokeHostFunction` and the footprint
 * operations), offers, liquidity pools, claimable balances, sponsorship and issuer
 * operations are not yet: each is OPERATION_NOT_ANALYSED, which blocks (fail-closed)
 * until its own reading lands (docs/chains/stellar.md §1).
 */

export interface StellarDeps {
  rpc: StellarRpc;
  /** G… accounts on Baret's reported list, with their reason code. */
  flagged: ReadonlyMap<string, string>;
}

const NATIVE = "native";
const DECIMALS = 7;
/** The largest trustline limit (int64 stroops): what "unlimited" means on Stellar. */
const MAX_LIMIT = 9_223_372_036_854_775_807n;
/** A new account starts with at least two base reserves. */
const MIN_STARTING_BALANCE = 10_000_000n;

/** A transfer the transaction makes, in base units, in operation order. */
interface Movement {
  op: number;
  from: string;
  to: string;
  /** `native` or `CODE:ISSUER`. */
  asset: string;
  amount: bigint;
  /** A path payment back to its own source: an exchange, whose loss is the rate's. */
  swap?: true;
  /** The lower bound of what a path payment delivers: the rate decides the rest. */
  atLeast?: true;
}

interface Analysis {
  chain: ChainConfig;
  source: string;
  user: string;
  ops: OperationRecord[];
  fee: bigint;
  movements: Movement[];
  drafts: FindingDraft[];
  /** The result code the transaction would fail with (Stellar's names); null: it would not. */
  failure: string | null;
  /** Accounts to read: every source, destination and merge target. */
  touched: Set<string>;
  /** Trustlines to read: every non-native asset a movement or changeTrust names. */
  lines: { account: string; asset: string }[];
}

export async function analyzeStellar(
  input: AdapterInput,
  deps: StellarDeps,
): Promise<AdapterResult> {
  const tx = decodeEnvelope((input.request as StellarRequest).xdr, input.chain.id);
  const source = base(tx.source);
  const user = input.account ? userOf(input.account) : source;
  const a: Analysis = {
    chain: input.chain,
    source,
    user,
    ops: tx.operations,
    fee: BigInt(tx.fee),
    movements: [],
    drafts: [],
    failure: null,
    touched: new Set([source, user]),
    lines: [],
  };

  readOperations(a);
  const ledger = await deps.rpc.latestLedger();
  const [accounts, lines] = await Promise.all([
    deps.rpc.accounts([...a.touched]),
    deps.rpc.trustlines(a.lines),
  ]);
  const state: State = { accounts, lines };

  detect(a, state, deps);
  replay(a, state);
  rules(a, input, state);
  if (input.payment) {
    // x402 on Stellar pays through a Soroban auth entry, which this adapter does not read yet.
    a.drafts.push({ code: "X402_SHAPE_INVALID", values: {}, details: { reason: "unsupported" } });
  }
  if (a.failure !== null) {
    a.drafts.unshift({ code: "SIMULATION_FAILED", values: {}, details: { reason: a.failure } });
  }

  const sources: SourceStatus[] = [
    { name: "stellar-rpc", status: "ok" },
    { name: "reported-list", status: deps.flagged.size > 0 ? "ok" : "skipped" },
  ];
  return {
    drafts: a.drafts,
    estimatedChanges: changes(a, state),
    allowances: [],
    sources,
    pinnedAt: { kind: "ledger", value: ledger.toString() },
    simulation: "preflight",
    confidence: "medium",
  };
}

// ------------------------------------------------------------------ decode → movements

function readOperations(a: Analysis): void {
  a.ops.forEach((op, i) => {
    const from = op.source ? base(op.source) : a.source;
    a.touched.add(from);
    switch (op.type) {
      case "createAccount":
        a.touched.add(op.destination);
        move(a, i, from, op.destination, NATIVE, op.startingBalance);
        break;
      case "payment": {
        const to = base(op.destination);
        a.touched.add(to);
        move(a, i, from, to, assetId(op.asset), op.amount);
        break;
      }
      case "pathPaymentStrictSend": {
        const to = base(op.destination);
        a.touched.add(to);
        const swap = to === from;
        move(a, i, from, "", assetId(op.sendAsset), op.sendAmount, { swap });
        move(a, i, "", to, assetId(op.destAsset), op.destMin, { swap, atLeast: true });
        break;
      }
      case "pathPaymentStrictReceive": {
        const to = base(op.destination);
        a.touched.add(to);
        const swap = to === from;
        // The source pays at most sendMax; the worst case is what a check must assume.
        move(a, i, from, "", assetId(op.sendAsset), op.sendMax, { swap });
        move(a, i, "", to, assetId(op.destAsset), op.destAmount, { swap });
        break;
      }
      case "accountMerge":
        a.touched.add(base(op.destination));
        break;
      case "changeTrust":
        if (op.line.getAssetType() === "liquidity_pool_shares") notAnalysed(a, op.type);
        else a.lines.push({ account: from, asset: assetId(op.line as Asset) });
        break;
      case "setOptions":
        if (op.setFlags !== undefined || op.clearFlags !== undefined) notAnalysed(a, "setFlags");
        break;
      case "manageData":
      case "bumpSequence":
        break;
      default:
        notAnalysed(a, op.type);
    }
  });
}

/**
 * Records one leg. A path payment is two legs: the source pays `sendAsset` into the order
 * book (`to` empty) and the destination receives `destAsset` from it (`from` empty).
 */
function move(
  a: Analysis,
  op: number,
  from: string,
  to: string,
  asset: string,
  amount: string,
  opts: { swap?: boolean; atLeast?: boolean } = {},
): void {
  const m: Movement = { op, from, to, asset, amount: stroops(amount) };
  if (opts.swap) m.swap = true;
  if (opts.atLeast) m.atLeast = true;
  a.movements.push(m);
  if (asset !== NATIVE) {
    if (from) a.lines.push({ account: from, asset });
    if (to) a.lines.push({ account: to, asset });
  }
}

function notAnalysed(a: Analysis, operation: string): void {
  if (a.drafts.some((d) => d.code === "OPERATION_NOT_ANALYSED" && d.values.operation === operation))
    return;
  a.drafts.push({ code: "OPERATION_NOT_ANALYSED", values: { operation } });
}

// ------------------------------------------------------------------ detectors

interface State {
  accounts: Map<string, StellarAccount | null>;
  lines: Map<string, StellarTrustline | null>;
}

function detect(a: Analysis, s: State, deps: StellarDeps): void {
  // The user's signers and thresholds after every setOptions the user's account runs.
  const me = s.accounts.get(a.user) ?? null;
  let master = me?.masterWeight ?? 1;
  let medium = me?.thresholds.medium ?? 0;
  let touchedAuth = false;

  a.ops.forEach((op) => {
    const from = op.source ? base(op.source) : a.source;
    if (from !== a.user) return;
    switch (op.type) {
      case "accountMerge":
        a.drafts.push({
          code: "ACCOUNT_MERGE_DETECTED",
          values: { recipient: base(op.destination) },
        });
        break;
      case "setOptions": {
        if (op.masterWeight !== undefined) {
          master = Number(op.masterWeight);
          touchedAuth = true;
        }
        if (op.medThreshold !== undefined) {
          medium = Number(op.medThreshold);
          touchedAuth = true;
        }
        const signer = op.signer;
        if (signer && Number(signer.weight ?? 0) > 0) {
          const key = signer.ed25519PublicKey
            ? signer.ed25519PublicKey
            : signer.sha256Hash
              ? `sha256:${hex(signer.sha256Hash)}`
              : signer.preAuthTx
                ? `preauth:${hex(signer.preAuthTx)}`
                : (signer.ed25519SignedPayload ?? "unknown");
          a.drafts.push({
            code: "AUTHORITY_CHANGE",
            values: { contract: a.user, recipient: key },
            details: { kind: "signer", weight: Number(signer.weight) },
          });
        }
        break;
      }
      case "changeTrust": {
        if (op.line.getAssetType() === "liquidity_pool_shares") break;
        const asset = label(a.chain, assetId(op.line as Asset));
        const limit = stroops(op.limit ?? "922337203685.4775807");
        if (limit === 0n) a.drafts.push({ code: "TRUSTLINE_REMOVED", values: { asset } });
        else {
          a.drafts.push({ code: "TRUSTLINE_CHANGE_DETECTED", values: { asset } });
          if (limit === MAX_LIMIT)
            a.drafts.push({ code: "UNLIMITED_TRUSTLINE", values: { asset } });
        }
        break;
      }
    }
  });
  // The user's own key can no longer approve a payment (weight 0, or a medium threshold
  // above its weight): the account now answers to its other signers only.
  if (touchedAuth && master < Math.max(medium, 1)) {
    a.drafts.push({ code: "MASTER_KEY_REMOVED", values: {} });
  }

  const named = new Set<string>();
  for (const m of a.movements) if (m.to) named.add(m.to);
  for (const op of a.ops) if (op.type === "accountMerge") named.add(base(op.destination));
  for (const account of named) {
    const reason = deps.flagged.get(account);
    if (reason !== undefined) {
      a.drafts.push({
        code: "KNOWN_MALICIOUS_ADDRESS",
        values: { address: account },
        details: { registry: { reasonCode: reason } },
      });
    }
  }
}

// ------------------------------------------------------------------ preflight

/**
 * Replays the operations in order against the state read: the result code Stellar would
 * give the first one that fails. Native spending must leave the reserve and the fee.
 */
function replay(a: Analysis, s: State): void {
  a.failure = failureOf(a, s);
}

function failureOf(a: Analysis, s: State): string | null {
  const exists = (account: string) => (s.accounts.get(account) ?? null) !== null;
  if (!exists(a.source)) return "tx_no_source_account";

  const native = new Map<string, bigint>();
  const lines = new Map<string, bigint>();
  const avail = (account: string): bigint | null => {
    const got = native.get(account);
    if (got !== undefined) return got;
    const acc = s.accounts.get(account) ?? null;
    if (acc === null) return null;
    let v = acc.balance - acc.reserve - acc.sellingLiabilities;
    if (account === a.source) v -= a.fee;
    native.set(account, v);
    return v;
  };
  if ((avail(a.source) ?? 0n) < 0n) return "tx_insufficient_balance";

  for (const [i, op] of a.ops.entries()) {
    const from = op.source ? base(op.source) : a.source;
    if (!exists(from)) return "op_no_source_account";
    switch (op.type) {
      case "createAccount":
        if (exists(op.destination)) return "op_already_exists";
        if (stroops(op.startingBalance) < MIN_STARTING_BALANCE) return "op_low_reserve";
        break;
      case "accountMerge":
        if (!exists(base(op.destination))) return "op_no_account";
        if ((s.accounts.get(from)?.subentries ?? 0) > 0) return "op_has_sub_entries";
        break;
      case "changeTrust": {
        if (op.line.getAssetType() === "liquidity_pool_shares") break;
        const line = s.lines.get(trustlineKey(from, assetId(op.line as Asset))) ?? null;
        if (stroops(op.limit ?? "1") === 0n && line !== null && line.balance > 0n)
          return "op_invalid_limit";
        break;
      }
    }
    for (const m of a.movements) {
      if (m.op !== i) continue;
      if (m.from && m.asset === NATIVE) {
        const v = avail(m.from);
        if (v === null) return "op_no_source_account";
        if (v < m.amount) return "op_underfunded";
        native.set(m.from, v - m.amount);
      } else if (m.from && !isIssuer(m.from, m.asset)) {
        const k = trustlineKey(m.from, m.asset);
        const line = s.lines.get(k) ?? null;
        if (line === null) return "op_src_no_trust";
        if (!line.authorized) return "op_src_not_authorized";
        const v = lines.get(k) ?? line.balance - line.sellingLiabilities;
        if (v < m.amount) return "op_underfunded";
        lines.set(k, v - m.amount);
      }
      if (m.to && m.asset === NATIVE) {
        if (op.type !== "createAccount" && !exists(m.to)) return "op_no_destination";
        const v = avail(m.to);
        if (v !== null) native.set(m.to, v + m.amount);
      } else if (m.to && !isIssuer(m.to, m.asset)) {
        if (!exists(m.to)) return "op_no_destination";
        const k = trustlineKey(m.to, m.asset);
        const line = s.lines.get(k) ?? null;
        if (line === null) return "op_no_trust";
        if (!line.authorized) return "op_not_authorized";
        const v = (lines.get(k) ?? line.balance) + m.amount;
        if (v > line.limit) return "op_line_full";
        lines.set(k, v);
      }
    }
  }
  return null;
}

// ------------------------------------------------------------------ policy rules

function rules(a: Analysis, input: AdapterInput, s: State): void {
  if (a.failure !== null) return; // a transaction that fails moves nothing
  const p = input.policy.core;
  if (p.maxLossPercent !== null) {
    let worst = 0;
    if (a.movements.some((m) => m.swap && m.from === a.user)) {
      // An exchange on the order book: what it loses is the rate, which a preflight cannot price.
      a.drafts.push({ code: "LOSS_PERCENT_UNAVAILABLE", values: {}, rule: "core.maxLossPercent" });
      worst = -1;
    }
    for (const asset of new Set(a.movements.filter((m) => !m.swap).map((m) => m.asset))) {
      if (worst < 0) break;
      const d = delta(a, a.user, asset);
      if (d >= 0n) continue;
      const pre = before(s, a.user, asset);
      if (pre === null || pre === 0n) {
        a.drafts.push({
          code: "LOSS_PERCENT_UNAVAILABLE",
          values: {},
          rule: "core.maxLossPercent",
        });
        worst = -1;
        break;
      }
      worst = Math.max(worst, Number((-d * 1_000_000n) / pre) / 10_000);
    }
    if (worst > p.maxLossPercent) {
      a.drafts.push({
        code: "ESTIMATED_LOSS_EXCEEDS_MAX",
        values: { actual: pct(worst), limit: pct(p.maxLossPercent) },
        rule: "core.maxLossPercent",
      });
    }
  }
  for (const floor of p.minPostBalances) {
    const parsed = parseCaip19(floor.asset);
    if (!parsed || parsed.chain !== input.chain.id || parsed.assetNamespace !== "slip44") continue;
    const pre = before(s, a.user, NATIVE);
    if (pre === null) {
      a.drafts.push({
        code: "POST_BALANCE_UNAVAILABLE",
        values: { asset: "XLM" },
        rule: "core.minPostBalances",
      });
      continue;
    }
    const d = delta(a, a.user, NATIVE);
    const after = pre + d;
    if (d < 0n && after < BigInt(floor.min)) {
      a.drafts.push({
        code: "POST_BALANCE_TOO_LOW",
        values: {
          actual: units(after < 0n ? 0n : after),
          limit: units(BigInt(floor.min)),
          asset: "XLM",
        },
        rule: "core.minPostBalances",
      });
    }
  }
}

/** Net change of one account's asset, the fee and a merge included. */
function delta(a: Analysis, account: string, asset: string): bigint {
  let d = 0n;
  for (const m of a.movements) {
    if (m.asset !== asset) continue;
    if (m.from === account) d -= m.amount;
    if (m.to === account) d += m.amount;
  }
  if (asset === NATIVE && account === a.source) d -= a.fee;
  return d;
}

function before(s: State, account: string, asset: string): bigint | null {
  if (asset === NATIVE) return s.accounts.get(account)?.balance ?? null;
  return s.lines.get(trustlineKey(account, asset))?.balance ?? null;
}

// ------------------------------------------------------------------ estimated changes

function changes(a: Analysis, s: State): BalanceChange[] {
  // A merge moves the whole native balance; it is known only after the read.
  a.ops.forEach((op, i) => {
    if (op.type !== "accountMerge") return;
    const from = op.source ? base(op.source) : a.source;
    const acc = s.accounts.get(from);
    if (!acc) return;
    // The fee is taken first; the merge moves what is left.
    const amount = from === a.source ? acc.balance - a.fee : acc.balance;
    a.movements.push({ op: i, from, to: base(op.destination), asset: NATIVE, amount });
  });
  if (a.failure !== null) return [];
  const out: BalanceChange[] = [];
  for (const asset of new Set([NATIVE, ...a.movements.map((m) => m.asset)])) {
    const d = delta(a, a.user, asset);
    if (d === 0n) continue;
    const pre = before(s, a.user, asset);
    const after = pre === null || pre + d < 0n ? null : pre + d;
    const native = asset === NATIVE;
    const id = native ? a.chain.nativeAsset.id : assetCaip19(a.chain, asset);
    out.push({
      account: `${a.chain.id}:${a.user}`,
      asset: {
        id,
        kind: native ? "native" : "fungible",
        symbol: native ? a.chain.nativeAsset.symbol : (asset.split(":")[0] ?? null),
        decimals: DECIMALS,
      },
      before: pre === null ? null : pre.toString(),
      after: after === null ? null : after.toString(),
      delta: d.toString(),
    });
  }
  return out;
}

// ------------------------------------------------------------------ helpers

/** A muxed M… account is its base G… account. */
function base(address: string): string {
  return address.startsWith("M") ? extractBaseAddress(address) : address;
}

function userOf(account: string): string {
  const address = parseCaip10(account)?.address ?? "";
  if (!StrKey.isValidEd25519PublicKey(address))
    throw new InvalidRequestError("account must be a Stellar G… account");
  return address;
}

export function assetId(asset: Asset): string {
  return asset.isNative() ? NATIVE : `${asset.getCode()}:${asset.getIssuer()}`;
}

/** `CODE:ISSUER` → `stellar:<net>/asset:CODE-ISSUER` (docs/architecture/engine.md §2). */
export function assetCaip19(chain: ChainConfig, asset: string): string {
  return `${chain.id}/asset:${asset.replace(":", "-")}`;
}

/** The chain's USDC by its symbol; any other asset by code and issuer, so a fake is visible. */
function label(chain: ChainConfig, asset: string): string {
  if (chain.usdc && chain.usdc.id === assetCaip19(chain, asset)) return chain.usdc.symbol;
  return asset;
}

function isIssuer(account: string, asset: string): boolean {
  return asset.split(":")[1] === account;
}

/** "12.5" (7 decimals at most) → stroops. */
export function stroops(amount: string): bigint {
  if (!/^\d+(\.\d{1,7})?$/.test(amount)) throw new InvalidRequestError("bad amount in operation");
  const [whole, frac = ""] = amount.split(".");
  return BigInt(whole ?? "0") * 10n ** BigInt(DECIMALS) + BigInt(frac.padEnd(DECIMALS, "0"));
}

/** Stroops → a short decimal string ("1.5"). */
export function units(raw: bigint): string {
  const neg = raw < 0n;
  const abs = neg ? -raw : raw;
  const b = 10n ** BigInt(DECIMALS);
  const frac = (abs % b).toString().padStart(DECIMALS, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${abs / b}${frac ? `.${frac}` : ""}`;
}

function pct(p: number): string {
  return `${Number(p.toFixed(2))}%`;
}

function hex(b: Uint8Array | string): string {
  return typeof b === "string" ? b : Buffer.from(b).toString("hex");
}
