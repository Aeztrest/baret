import type {
  AdapterInput,
  AdapterResult,
  Allowance,
  BalanceChange,
  ChainConfig,
  FindingDraft,
  SourceStatus,
} from "@baret/core";
import {
  feeFindings,
  InvalidRequestError,
  lookalikeFindings,
  looksLikeInstructions,
  merchantPinFindings,
  nameLooksLikeInstructions,
  parseCaip10,
  parseCaip19,
  unreadRuleFindings,
} from "@baret/core";
import {
  Account,
  Address,
  type Asset,
  extractBaseAddress,
  Operation,
  type OperationRecord,
  StrKey,
  scValToNative,
  type Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { decodeEnvelope, PASSPHRASES } from "./decode.js";
import type { StellarHistory } from "./history.js";
import { looksAlike } from "./lookalike.js";
import type { StellarRequest } from "./request.js";
import {
  type ContractKind,
  type StellarAccount,
  type StellarRpc,
  type StellarTrustline,
  toAsset,
  trustlineKey,
} from "./rpc.js";
import { challengeFindings, signInChallenge } from "./sign-in.js";
import {
  type AuthEntry,
  approveCall,
  authEntries,
  type SorobanCall,
  sorobanCall,
  type TokenEvent,
  tokenEvent,
  withoutAuth,
} from "./soroban.js";
import { spendLimitRefusal, walletTransfer } from "./spend-limit.js";

/**
 * One Stellar analysis (Phase 1 shape, D9): decode the envelope, read every account and
 * trustline it touches at one ledger, replay the classic operations against that state
 * (the preflight: would it fail on chain, and what would it move), the Stellar detectors
 * and the policy rules, handed to the engine as finding drafts.
 *
 * Classic operations are replayed here. A Soroban contract call is simulated by the RPC
 * (authorisations removed, recording mode) and read from its token events (T3.1a).
 * Contract deployment, offers, liquidity pools, claimable balances, sponsorship and issuer
 * operations are not read yet: each is OPERATION_NOT_ANALYSED, which blocks (fail-closed)
 * until its own reading lands (docs/chains/stellar.md §1).
 */

export interface StellarDeps {
  rpc: StellarRpc;
  /**
   * G… and C… addresses on the reported lists, with their reason code. A function returns the
   * current list; when it throws (a fetched list is missing or too old, ADR-0025), the source
   * is unavailable and the verdict fails closed.
   */
  flagged: ReadonlyMap<string, string> | (() => ReadonlyMap<string, string>);
  /** Addresses Baret vouches for on this chain: its own contracts and the demo's accounts. */
  knownAddresses?: readonly string[];
  /**
   * The user's recent payments, for the address-poisoning check. Absent: skipped, and the
   * source says so; failing at runtime: COUNTERPARTY_HISTORY_UNAVAILABLE (Caution).
   */
  history?: StellarHistory;
  /** The chain's `MerchantSpendPolicy` (packages/chains deployments); null: none. */
  spendPolicy: string | null;
}

const NATIVE = "native";
const DECIMALS = 7;
/** The largest trustline limit (int64 stroops): what "unlimited" means on Stellar. */
const MAX_LIMIT = 9_223_372_036_854_775_807n;
/** A new account starts with at least two base reserves. */
const MIN_STARTING_BALANCE = 10_000_000n;
/** An allowance at or above this is unlimited (as on EVM: the largest uint96). */
const UNLIMITED_ALLOWANCE = 2n ** 96n;
/** Auth tree shape the call-shape warnings start at (the legacy server's thresholds). */
const DEEP_NESTING = 5;
const MANY_INVOCATIONS = 20;
/** Seconds a ledger takes to close, to turn an allowance's expiry ledger into a time. */
const LEDGER_SECONDS = 5;
/** An account created less than this many ledgers (72 hours) ago is fresh, as on NEAR. */
export const FRESH_LEDGERS = (72 * 3600) / LEDGER_SECONDS;
/** Contract tokens whose name and symbol one check reads. */
const MAX_LABELS = 5;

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
  /** Read from a simulation's token events: the simulation already checked it can run. */
  soroban?: true;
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
  /** The Soroban contract call, when the transaction makes one. */
  call: SorobanCall | null;
  /** Its op index. */
  callOp: number;
  auth: AuthEntry[];
  /** What each contract the call names runs. */
  kinds: Map<string, ContractKind | null>;
  /** Allowances the user grants (Soroban `approve`). */
  approvals: Extract<TokenEvent, { kind: "approve" }>[];
  /** The host error of the simulation; null: none, or no Soroban call. */
  hostError: string | null;
  /** The smart wallet's refusal, predicted from Baret's spend-limit policy (spend-limit.ts). */
  spendRefusal: string | null;
}

export async function analyzeStellar(
  input: AdapterInput,
  deps: StellarDeps,
): Promise<AdapterResult> {
  const tx = decodeEnvelope((input.request as StellarRequest).xdr, input.chain.id);
  const challenge = signInChallenge(tx);
  if (challenge) {
    const signer = input.account ? userOf(input.account) : challenge.account;
    return {
      drafts: challengeFindings(challenge, signer, input),
      estimatedChanges: [],
      allowances: [],
      sources: [{ name: "stellar-rpc", status: "ok" }],
      pinnedAt: { kind: "ledger", value: (await deps.rpc.latestLedger()).toString() },
      simulation: "preflight",
      confidence: "medium",
    };
  }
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
    call: null,
    callOp: 0,
    auth: [],
    kinds: new Map(),
    approvals: [],
    hostError: null,
    spendRefusal: null,
  };

  readOperations(a);
  const ledger = await deps.rpc.latestLedger();
  if (a.call) await simulate(a, tx, deps);
  const payTo = input.payment?.requirements.payTo;
  if (payTo && isAccount(payTo)) a.touched.add(payTo);
  if (a.call && deps.spendPolicy) await spendLimit(a, deps.spendPolicy, deps, input.now);
  const [accounts, lines, held] = await Promise.all([
    deps.rpc.accounts([...a.touched].filter(isAccount)),
    deps.rpc.trustlines(a.lines),
    isContract(user) ? contractHoldings(a, deps.rpc) : new Map<string, bigint | null>(),
  ]);
  const state: State = { accounts, lines, held };

  detect(a, state);
  const listSource = reported(a, input, deps);
  if (a.call) contractFindings(a);
  replay(a, state);
  rules(a, input, state);
  const paid = payees(a, input);
  freshAccounts(a, paid, state, ledger);
  const [historySource] = await Promise.all([lookalikes(a, input, deps), tokenLabels(a, deps)]);
  a.drafts.push(...feeFindings(input.policy, a.source === user ? a.fee : 0n));
  a.drafts.push(...unreadRuleFindings(input.policy, paid.length > 0 || a.approvals.length > 0));
  if (input.payment) payment(a, input);
  if (a.failure !== null) {
    a.drafts.unshift({ code: "SIMULATION_FAILED", values: {}, details: { reason: a.failure } });
  }

  const sources: SourceStatus[] = [
    { name: "stellar-rpc", status: "ok" },
    listSource,
    ...(historySource ? [historySource] : []),
  ];
  return {
    drafts: a.drafts,
    estimatedChanges: changes(a, state),
    allowances: a.failure !== null ? [] : allowances(a, input, ledger),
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
      case "invokeHostFunction": {
        const call = sorobanCall(op);
        if (call === null) {
          // Deploying a contract or uploading Wasm: what it enables later is not readable now.
          const kind = op.func.type.replace("hostFunctionType", "");
          notAnalysed(a, kind.charAt(0).toLowerCase() + kind.slice(1));
          break;
        }
        a.call = call;
        a.callOp = i;
        a.auth.push(...authEntries(op));
        break;
      }
      case "extendFootprintTtl":
      case "restoreFootprint":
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
  push(a, m);
}

function push(a: Analysis, m: Movement): void {
  a.movements.push(m);
  for (const account of [m.from, m.to]) {
    if (!isAccount(account)) continue;
    a.touched.add(account);
    // A trustline holds a classic asset of a G… account; a contract token has none.
    if (m.asset.includes(":")) a.lines.push({ account, asset: m.asset });
  }
}

// ------------------------------------------------------------------ Soroban

/**
 * The contract call, simulated with its authorisations removed (soroban.ts `withoutAuth`):
 * its token events become movements and allowances. A token event names its contract; one
 * that claims to be a classic asset's Stellar Asset Contract counts as that asset only when
 * the ledger says the contract is a SAC and its id is that asset's: any contract can emit
 * an event saying "USDC".
 */
async function simulate(a: Analysis, tx: Transaction, deps: StellarDeps): Promise<void> {
  const call = a.call as SorobanCall;
  const passphrase = PASSPHRASES[a.chain.id] as string;
  const sim = await deps.rpc.simulate(withoutAuth(tx, passphrase));
  a.hostError = sim.error;
  const events = sim.events.map(tokenEvent).filter((e): e is TokenEvent => e !== null);

  const named = new Set<string>([call.contract]);
  for (const e of a.auth) for (const c of e.contracts) named.add(c);
  for (const e of events) {
    named.add(e.contract);
    if (e.kind !== "approve") for (const x of [e.from, e.to]) if (isContract(x)) named.add(x);
  }
  a.kinds = await deps.rpc.contracts([...named]);

  // The call's own arguments first: an approve is readable even when no event came back.
  const direct = approveCall(call);
  if (direct && direct.from === a.user) a.approvals.push(direct);
  for (const e of events) {
    if (e.kind === "approve") {
      const seen = a.approvals.some((x) => x.contract === e.contract && x.spender === e.spender);
      if (e.from === a.user && !seen) a.approvals.push(e);
      continue;
    }
    const sac =
      e.claims !== null &&
      a.kinds.get(e.contract) === "stellar-asset" &&
      toAsset(e.claims).contractId(passphrase) === e.contract;
    push(a, {
      op: a.callOp,
      from: e.from,
      to: e.to,
      asset: sac ? (e.claims as string) : e.contract,
      amount: e.amount,
      soroban: true,
    });
  }
}

/**
 * A payment out of a smart wallet that Baret's policy guards: the wallet's refusal is
 * predicted, since the simulation (recording mode) never runs the wallet's check. The key
 * that signs is taken to be the transaction's source, as in the agent setup (the agent
 * pays its own fee). State that cannot be read fails closed.
 */
async function spendLimit(
  a: Analysis,
  policy: string,
  deps: StellarDeps,
  now: number,
): Promise<void> {
  const t = walletTransfer(a.call as SorobanCall);
  if (!t) return;
  try {
    a.spendRefusal = await spendLimitRefusal(
      deps.rpc,
      PASSPHRASES[a.chain.id] as string,
      policy,
      t,
      a.source,
      now,
    );
  } catch {
    a.spendRefusal = "E_VAULT_UNREADABLE";
  }
}

/** What the contract call asks of the user, beyond the balances it moves. */
function contractFindings(a: Analysis): void {
  const call = a.call as SorobanCall;
  const unsigned = new Set<string>();
  let depth = 0;
  let count = 0;
  let truncated = false;
  for (const e of a.auth) {
    if (e.address !== null && e.address !== a.user && !e.signed) unsigned.add(e.address);
    depth = Math.max(depth, e.depth);
    count += e.count;
    truncated ||= e.truncated;
  }
  for (const address of unsigned)
    a.drafts.push({ code: "UNSIGNED_AUTH_ENTRY", values: { address } });
  if (depth >= DEEP_NESTING)
    a.drafts.push({ code: "DEEP_CALL_NESTING", values: { count: String(depth) } });
  if (count >= MANY_INVOCATIONS)
    a.drafts.push({ code: "HIGH_OPERATION_COUNT", values: { count: String(count) } });
  if (truncated)
    a.drafts.push({
      code: "LOW_CONFIDENCE_INCOMPLETE_DATA",
      values: {},
      details: { reason: "auth_tree_capped" },
    });

  // A contract the user's call or authorisation reaches that is not a Stellar Asset Contract
  // is code nothing vouches for (no Soroban contract list yet: T3.1c).
  const reached = new Set<string>([call.contract]);
  for (const e of a.auth) if (e.address === a.user) for (const c of e.contracts) reached.add(c);
  const unknown = [...reached].filter((c) => a.kinds.get(c) !== "stellar-asset");
  for (const contract of unknown)
    a.drafts.push({ code: "UNKNOWN_CONTRACT_EXPOSURE", values: { contract } });

  // Value the user sends to such a contract while nothing comes back: it only takes.
  if (!a.movements.some((m) => m.soroban && m.to === a.user)) {
    const kept = new Map<string, Movement>();
    for (const m of a.movements) {
      if (!m.soroban || m.from !== a.user || a.kinds.get(m.to) !== "wasm") continue;
      const prev = kept.get(m.to);
      if (!prev || m.amount > prev.amount) kept.set(m.to, m);
    }
    for (const [contract, m] of kept) {
      a.drafts.push({
        code: "VALUE_KEPT_BY_UNKNOWN_CONTRACT",
        values: {
          contract,
          amount: amountText(a.chain, m.asset, m.amount),
          asset: label(a.chain, m.asset),
        },
      });
    }
  }

  for (const ap of a.approvals) {
    if (ap.amount === 0n) continue; // approve(0) takes an allowance away
    const asset = label(a.chain, ap.contract);
    if (ap.amount >= UNLIMITED_ALLOWANCE) {
      const spent = a.movements
        .filter((m) => m.soroban && m.from === a.user && m.asset === tokenAsset(a, ap.contract))
        .reduce((sum, m) => sum + m.amount, 0n);
      a.drafts.push({
        code: "APPROVAL_UNLIMITED",
        values: {
          spender: ap.spender,
          asset,
          amount: spent > 0n ? amountText(a.chain, ap.contract, spent) : "",
        },
        details: { contract: ap.contract, standard: "sep41", neededAmountKnown: spent > 0n },
      });
    } else {
      a.drafts.push({
        code: "APPROVAL_GRANTED",
        values: { spender: ap.spender, amount: amountText(a.chain, ap.contract, ap.amount), asset },
        details: { contract: ap.contract, standard: "sep41" },
      });
    }
    // A plain account that may spend the user's tokens later: how approval phishing works.
    if (isAccount(ap.spender)) {
      a.drafts.push({
        code: "APPROVAL_TO_WALLET",
        values: { spender: ap.spender, contract: ap.contract },
      });
    }
  }
}

/** The movement asset a token contract's transfers are counted under. */
function tokenAsset(a: Analysis, contract: string): string {
  const m = a.movements.find(
    (x) => x.soroban && (x.asset === contract || sacOf(a.chain, x.asset) === contract),
  );
  return m ? m.asset : contract;
}

function allowances(a: Analysis, input: AdapterInput, ledger: number): Allowance[] {
  return a.approvals
    .filter((ap) => ap.amount > 0n)
    .map((ap) => ({
      owner: `${a.chain.id}:${ap.from}`,
      spender: `${a.chain.id}:${ap.spender}`,
      asset: {
        id: assetCaip19(
          a.chain,
          usdcSac(a.chain) === ap.contract ? usdcAsset(a.chain) : ap.contract,
        ),
        kind: "fungible" as const,
        symbol: usdcSac(a.chain) === ap.contract ? (a.chain.usdc?.symbol ?? null) : null,
        decimals: usdcSac(a.chain) === ap.contract ? DECIMALS : null,
      },
      amount: ap.amount.toString(),
      unlimited: ap.amount >= UNLIMITED_ALLOWANCE,
      scope: "token" as const,
      via: "transaction" as const,
      // An allowance lapses at a ledger; its time is an estimate from the close rate.
      expiresAt:
        ap.expirationLedger === null
          ? null
          : input.now + Math.max(0, ap.expirationLedger - ledger) * LEDGER_SECONDS,
    }));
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
  /**
   * The user's own balances by asset when the user is a contract account (a smart
   * wallet): Stellar Asset Contract data, since a C… account has no account entry or
   * trustlines. Empty for a G… user.
   */
  held: Map<string, bigint | null>;
}

/**
 * A contract account's balance of each classic asset the transaction moves for it (and
 * XLM, for the floor rule), read from the asset's Stellar Asset Contract: the persistent
 * entry `Balance(address)` holds `{ amount, authorized, clawback }`. No entry means it
 * holds none. A contract token's balance is the token's own business (null: unknown, so
 * the loss rule cannot price it and fails closed).
 */
async function contractHoldings(a: Analysis, rpc: StellarRpc): Promise<Map<string, bigint | null>> {
  const assets = new Set([NATIVE]);
  for (const m of a.movements) if (m.from === a.user || m.to === a.user) assets.add(m.asset);
  const out = new Map<string, bigint | null>();
  const classic = [...assets].filter((asset) => {
    const sac = sacOf(a.chain, asset);
    if (sac === null) out.set(asset, null);
    return sac !== null;
  });
  const key = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Balance"), new Address(a.user).toScVal()]);
  const vals = await rpc.contractData(
    classic.map((asset) => ({
      contract: sacOf(a.chain, asset) as string,
      key,
      durability: "persistent" as const,
    })),
  );
  classic.forEach((asset, i) => {
    out.set(asset, sacBalance(vals[i] ?? null));
  });
  return out;
}

function sacBalance(val: xdr.ScVal | null): bigint | null {
  if (val === null) return 0n;
  try {
    const amount = (scValToNative(val) as { amount?: unknown }).amount;
    return typeof amount === "bigint" && amount >= 0n ? amount : null;
  } catch {
    return null;
  }
}

function detect(a: Analysis, s: State): void {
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
}

// ------------------------------------------------------------------ counterparties

/** Every address the request pays, merges into, grants an allowance to or calls. */
function namedAddresses(a: Analysis): Set<string> {
  const named = new Set<string>();
  for (const m of a.movements) if (m.to) named.add(m.to);
  for (const op of a.ops) if (op.type === "accountMerge") named.add(base(op.destination));
  for (const ap of a.approvals) named.add(ap.spender);
  if (a.call) named.add(a.call.contract);
  return named;
}

/** Who issues the assets the request moves or opens a trustline to. */
function issuers(a: Analysis): string[] {
  const assets = [...a.movements.map((m) => m.asset), ...a.lines.map((l) => l.asset)];
  return assets.map((x) => x.split(":")[1] ?? "").filter(isAccount);
}

/**
 * The reported lists: every address the request names, the contract of every token it moves
 * and the issuer of every asset, since most listed Stellar accounts issue scam assets.
 */
function reported(a: Analysis, input: AdapterInput, deps: StellarDeps): SourceStatus {
  let list: ReadonlyMap<string, string>;
  try {
    list = typeof deps.flagged === "function" ? deps.flagged() : deps.flagged;
  } catch {
    const p = input.policy.core;
    if (p.blockKnownMalicious || p.blockRiskyContracts) {
      a.drafts.push({
        code: "REPUTATION_DATA_UNAVAILABLE",
        values: {},
        details: { sources: ["reported-list"] },
        rule: p.blockKnownMalicious ? "core.blockKnownMalicious" : "core.blockRiskyContracts",
      });
    }
    return { name: "reported-list", status: "unavailable" };
  }
  const tokens = a.movements.map((m) => m.asset).filter(isContract);
  for (const address of new Set([...namedAddresses(a), ...tokens, ...issuers(a)])) {
    const reason = list.get(address);
    if (reason === undefined) continue;
    a.drafts.push({
      code: "KNOWN_MALICIOUS_ADDRESS",
      values: { address },
      details: { registry: { reasonCode: reason } },
    });
  }
  return { name: "reported-list", status: list.size > 0 ? "ok" : "skipped" };
}

/** Accounts the request sends the user's value to, the 402's payee included. */
function payees(a: Analysis, input: AdapterInput): string[] {
  const out = new Set<string>();
  // A path payment leaves through the order book: its receiver is the leg that delivers.
  const pathOps = new Set(a.movements.filter((m) => m.from === a.user && !m.to).map((m) => m.op));
  for (const m of a.movements) {
    if (m.to && (m.from === a.user || (m.from === "" && pathOps.has(m.op)))) out.add(m.to);
  }
  for (const op of a.ops) if (op.type === "accountMerge") out.add(base(op.destination));
  const payTo = input.payment?.requirements.payTo;
  if (payTo && (isAccount(payTo) || isContract(payTo))) out.add(payTo);
  out.delete(a.user);
  return [...out];
}

/**
 * A payee that does not exist yet, or was created in the last 72 hours. An account's sequence
 * number starts at its creation ledger and only counts up, so the ledger entry dates it with
 * no index: an account can look younger than it is (`bumpSequence`), never older. A contract
 * has no such date and is not judged here.
 */
function freshAccounts(a: Analysis, paid: string[], s: State, ledger: number): void {
  for (const address of paid.filter(isAccount)) {
    // Read with the rest of the state; the 402's payee may not be in the transaction.
    if (!s.accounts.has(address)) continue;
    const acc = s.accounts.get(address) ?? null;
    const created = acc === null ? null : Number(acc.sequence >> 32n);
    if (created !== null && ledger - created >= FRESH_LEDGERS) continue;
    a.drafts.push({
      code: "REPUTATION_FRESH_ACCOUNT",
      values: { address },
      details: { createdAtLedger: created },
    });
  }
}

/** Copies of an address the user knows (address poisoning), the user's payments included. */
async function lookalikes(
  a: Analysis,
  input: AdapterInput,
  deps: StellarDeps,
): Promise<SourceStatus | null> {
  const usdc = usdcAsset(a.chain).split(":")[1];
  const sac = usdcSac(a.chain);
  const known = new Set([
    ...(deps.knownAddresses ?? []),
    ...(usdc ? [usdc] : []),
    ...(sac ? [sac] : []),
  ]);
  const payTo = input.payment?.requirements.payTo ?? null;
  const named = [...namedAddresses(a), ...issuers(a), ...(payTo ? [payTo] : [])];
  let source: SourceStatus | null = null;
  let seen = { pastPayees: [] as string[], marks: [] as string[] };
  // Horizon indexes accounts; a contract account's payments are not in it.
  if (isAccount(a.user) && named.some((x) => !known.has(x) && x !== a.user)) {
    if (!deps.history) source = { name: "payment-history", status: "skipped" };
    else {
      try {
        seen = await deps.history.payments(a.user);
        source = { name: "payment-history", status: "ok" };
      } catch {
        a.drafts.push({ code: "COUNTERPARTY_HISTORY_UNAVAILABLE", values: {} });
        source = { name: "payment-history", status: "unavailable" };
      }
    }
  }
  a.drafts.push(
    ...lookalikeFindings({ named, known, self: a.user, payee: payTo, ...seen, alike: looksAlike }),
  );
  return source;
}

/**
 * Tokens whose label is a message to whoever reads it. A classic asset has only its code; a
 * contract token answers `symbol` and `name`. The verdict names the token by its address and
 * never repeats the text. A token that answers neither is left to the unknown-contract check.
 */
async function tokenLabels(a: Analysis, deps: StellarDeps): Promise<void> {
  const assets = new Set([...a.movements.map((m) => m.asset), ...a.lines.map((l) => l.asset)]);
  const flag = (contract: string) =>
    a.drafts.push({ code: "TOKEN_LABEL_INSTRUCTIONS", values: { contract } });
  for (const asset of assets) {
    if (asset.includes(":") && looksLikeInstructions(asset.split(":")[0] ?? "")) flag(asset);
  }
  const sac = usdcSac(a.chain);
  const tokens = [...assets].filter(
    (x) => isContract(x) && x !== sac && a.kinds.get(x) !== "stellar-asset",
  );
  await Promise.all(
    tokens.slice(0, MAX_LABELS).map(async (token) => {
      const [symbol, name] = await Promise.all([
        readText(a, deps.rpc, token, "symbol"),
        readText(a, deps.rpc, token, "name"),
      ]);
      if (looksLikeInstructions(symbol) || nameLooksLikeInstructions(name)) flag(token);
    }),
  );
}

async function readText(a: Analysis, rpc: StellarRpc, token: string, fn: string): Promise<string> {
  const tx = new TransactionBuilder(new Account(a.source, "0"), {
    fee: "100",
    networkPassphrase: PASSPHRASES[a.chain.id] as string,
  })
    .addOperation(Operation.invokeContractFunction({ contract: token, function: fn, args: [] }))
    .setTimeout(0)
    .build();
  const { result } = await rpc.simulate(tx);
  const text = result ? scValToNative(result) : null;
  return typeof text === "string" ? text : "";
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
      if (m.op !== i || m.soroban) continue;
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
  // The wallet's authorisation runs before the call it guards.
  if (a.spendRefusal !== null) return a.spendRefusal;
  // The classic checks passed; a contract call that the host rejects still fails.
  return a.hostError === null ? null : a.hostError.replace(/^HostError: /, "");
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
  if (isContract(account)) return s.held.get(asset) ?? null;
  if (asset === NATIVE) return s.accounts.get(account)?.balance ?? null;
  return s.lines.get(trustlineKey(account, asset))?.balance ?? null;
}

// ------------------------------------------------------------------ x402

const HOUR = 3600;
const DAY = 86_400;

/**
 * An agent payment: does the transaction pay what the 402 asked, inside the caps? On
 * Stellar x402 pays with a SEP-41 `transfer` (usually the USDC SAC) that the payer
 * authorises with an auth entry; a classic payment is read the same way.
 */
function payment(a: Analysis, input: AdapterInput): void {
  const pay = input.payment;
  if (!pay) return;
  const req = pay.requirements;
  const x = input.policy.core.x402;
  const paid = a.movements.find((m) => m.from === a.user && m.to !== "" && m.amount > 0n);
  if (!paid) {
    a.drafts.push({ code: "X402_SHAPE_INVALID", values: {} });
    return;
  }
  if (req.network !== input.chain.id) {
    a.drafts.push({
      code: "X402_NETWORK_MISMATCH",
      values: { expected: req.network, actual: input.chain.id },
    });
  }
  if (paid.to !== req.payTo) {
    a.drafts.push({
      code: "X402_DESTINATION_MISMATCH",
      values: { expected: req.payTo, actual: paid.to },
    });
  }
  const wanted = requiredAsset(req.asset, input.chain);
  if (wanted === undefined || !sameAsset(input.chain, paid.asset, wanted)) {
    a.drafts.push({
      code: "X402_ASSET_MISMATCH",
      values: { expected: wanted ?? req.asset, actual: paid.asset },
    });
  }
  if (BigInt(req.amount) !== paid.amount) {
    a.drafts.push({
      code: "X402_AMOUNT_MISMATCH",
      values: { expected: req.amount, actual: paid.amount.toString() },
    });
  }
  const symbol = wanted === undefined ? req.asset : label(input.chain, wanted);
  const fmt = (v: bigint) =>
    wanted === undefined ? v.toString() : amountText(input.chain, wanted, v);
  const allowed = x.allowedAssets.map((id) => requiredAsset(id, input.chain));
  if (!x.allowedAssets.includes(req.asset)) {
    // The code of an allowed asset from another issuer: a fake USDC, not an unknown token.
    const copies = (id: string) => id.includes(":") && id.split(":")[0] === wanted?.split(":")[0];
    a.drafts.push(
      wanted?.includes(":") && allowed.some((id) => id !== undefined && copies(id))
        ? {
            code: "X402_NON_CANONICAL_ASSET",
            values: { asset: wanted.split(":")[0] ?? "", contract: wanted },
            rule: "core.x402.allowedAssets",
          }
        : {
            code: "X402_ASSET_NOT_ALLOWED",
            values: { asset: symbol },
            rule: "core.x402.allowedAssets",
          },
    );
  }
  if (x.requireMemo && !req.memo) {
    a.drafts.push({ code: "X402_MEMO_MISSING", values: {}, rule: "core.x402.requireMemo" });
  }
  const origin = new URL(pay.origin).origin;
  if (
    x.allowedMerchantOrigins.length > 0 &&
    !x.allowedMerchantOrigins.some((o) => new URL(o).origin === origin)
  ) {
    a.drafts.push({
      code: "X402_MERCHANT_NOT_ALLOWED",
      values: { origin },
      rule: "core.x402.allowedMerchantOrigins",
    });
  }
  const amount = paid.amount > BigInt(req.amount) ? paid.amount : BigInt(req.amount);
  a.drafts.push(
    ...merchantPinFindings(input.policy, {
      origin,
      sameOrigin: (pinned) => new URL(pinned).origin === origin,
      network: input.chain.id,
      // What actually leaves, not what the 402 says: the mismatch rules cover the gap.
      payTo: paid.to,
      asset: req.asset,
      amount,
      symbol,
      format: fmt,
      samePayee: (p, q) => p === q,
      sameAsset: (p, q) => {
        const pa = requiredAsset(p, input.chain);
        const qa = requiredAsset(q, input.chain);
        return pa !== undefined && qa !== undefined && sameAsset(input.chain, pa, qa);
      },
    }),
  );
  const cap = x.caps.find((c) => c.asset === req.asset);
  if (!cap) return;
  if (cap.perTx !== null && amount > BigInt(cap.perTx)) {
    a.drafts.push({
      code: "X402_PER_TX_CAP_EXCEEDED",
      values: { origin, actual: fmt(amount), cap: fmt(BigInt(cap.perTx)), asset: symbol },
      rule: "core.x402.caps",
    });
  }
  const windows = [
    { limit: cap.perHour, seconds: HOUR, code: "X402_HOURLY_CAP_EXCEEDED" },
    { limit: cap.perDay, seconds: DAY, code: "X402_DAILY_CAP_EXCEEDED" },
  ] as const;
  const set = windows.filter((w) => w.limit !== null);
  if (set.length > 0 && !pay.spendHistory) {
    a.drafts.push({ code: "X402_SPEND_HISTORY_UNAVAILABLE", values: {}, rule: "core.x402.caps" });
    return;
  }
  for (const w of set) {
    const spent = (pay.spendHistory ?? [])
      .filter(
        (r) =>
          r.asset === req.asset && r.timestamp > input.now - w.seconds && r.timestamp <= input.now,
      )
      .reduce((sum, r) => sum + BigInt(r.amount), 0n);
    if (spent + amount > BigInt(w.limit as string)) {
      a.drafts.push({
        code: w.code,
        values: {
          amount: fmt(amount),
          actual: fmt(spent + amount),
          cap: fmt(BigInt(w.limit as string)),
          asset: symbol,
        },
        rule: "core.x402.caps",
      });
    }
  }
}

/** A CAIP-19 id on this chain → `native`, `CODE:ISSUER` or `C…`; undefined otherwise. */
function requiredAsset(id: string, chain: ChainConfig): string | undefined {
  const p = parseCaip19(id);
  if (!p || p.chain !== chain.id) return undefined;
  if (p.assetNamespace === "slip44") return NATIVE;
  if (p.assetNamespace === "asset") return p.assetReference.replace("-", ":");
  if (p.assetNamespace === "sep41" && isContract(p.assetReference)) return p.assetReference;
  return undefined;
}

/** One asset, whether named as a classic asset or as its Stellar Asset Contract. */
function sameAsset(chain: ChainConfig, x: string, y: string): boolean {
  return x === y || sacOf(chain, x) === y || sacOf(chain, y) === x;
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
    const classic = native || asset.includes(":");
    const id = native ? a.chain.nativeAsset.id : assetCaip19(a.chain, asset);
    out.push({
      account: `${a.chain.id}:${a.user}`,
      asset: {
        id,
        kind: native ? "native" : "fungible",
        // A contract token's symbol and decimals are its own calls, not read yet.
        symbol: native
          ? a.chain.nativeAsset.symbol
          : classic
            ? (asset.split(":")[0] ?? null)
            : null,
        decimals: classic ? DECIMALS : null,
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
  if (!isAccount(address) && !isContract(address))
    throw new InvalidRequestError("account must be a Stellar G… account or C… contract account");
  return address;
}

export function assetId(asset: Asset): string {
  return asset.isNative() ? NATIVE : `${asset.getCode()}:${asset.getIssuer()}`;
}

/**
 * `CODE:ISSUER` → `stellar:<net>/asset:CODE-ISSUER`; a contract token `C…` →
 * `stellar:<net>/sep41:C…` (docs/architecture/engine.md §2).
 */
export function assetCaip19(chain: ChainConfig, asset: string): string {
  if (asset === NATIVE) return chain.nativeAsset.id;
  if (isContract(asset)) return `${chain.id}/sep41:${asset}`;
  return `${chain.id}/asset:${asset.replace(":", "-")}`;
}

/** The chain's USDC by its symbol; any other asset by code and issuer, so a fake is visible. */
function label(chain: ChainConfig, asset: string): string {
  if (chain.usdc && (chain.usdc.id === assetCaip19(chain, asset) || usdcSac(chain) === asset))
    return chain.usdc.symbol;
  if (asset === NATIVE) return chain.nativeAsset.symbol;
  return asset;
}

/** A classic asset's or the chain's USDC amount in units; a contract token's in base units. */
function amountText(chain: ChainConfig, asset: string, raw: bigint): string {
  return asset === NATIVE || asset.includes(":") || usdcSac(chain) === asset
    ? units(raw)
    : raw.toString();
}

/** The chain's USDC as `CODE:ISSUER`. */
function usdcAsset(chain: ChainConfig): string {
  const ref = chain.usdc ? (parseCaip19(chain.usdc.id)?.assetReference ?? "") : "";
  return ref.replace("-", ":");
}

/** The Stellar Asset Contract of the chain's USDC. */
function usdcSac(chain: ChainConfig): string | null {
  return chain.usdc ? sacOf(chain, usdcAsset(chain)) : null;
}

/** The Stellar Asset Contract id of a classic asset; null for a contract token. */
function sacOf(chain: ChainConfig, asset: string): string | null {
  if (asset !== NATIVE && !asset.includes(":")) return null;
  return toAsset(asset).contractId(PASSPHRASES[chain.id] as string);
}

function isAccount(address: string): boolean {
  return StrKey.isValidEd25519PublicKey(address);
}

function isContract(address: string): boolean {
  return StrKey.isValidContract(address);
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
