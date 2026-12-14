import {
  Address,
  Operation,
  type OperationRecord,
  StrKey,
  scValToNative,
  type Transaction,
  TransactionBuilder,
  type xdr,
} from "@stellar/stellar-sdk";

/**
 * Soroban reading (T3.1a): the invocation a transaction makes, the authorisations it
 * carries, and the token events a simulation of it emits. Pure: the RPC calls live in
 * rpc.ts, the decisions in pipeline.ts.
 */

/** The top-level contract call of an `invokeHostFunction` operation. */
export interface SorobanCall {
  contract: string;
  fn: string;
  args: xdr.ScVal[];
}

/** One authorisation the transaction carries. */
export interface AuthEntry {
  /** The account or contract that authorises; null: the transaction's source signs it. */
  address: string | null;
  /** Its signature is present (or it is the source's, covered by the transaction signature). */
  signed: boolean;
  /** Every contract the authorised tree calls, root first. */
  contracts: string[];
  /** Depth of the deepest sub-invocation (the root is 0). */
  depth: number;
  /** Invocations in the tree. */
  count: number;
  /** The tree went past the parser's caps: the real tree is at least that large. */
  truncated: boolean;
}

/** A contract event, decoded only as far as the RPC layer can without judging it. */
export interface ContractEvent {
  contract: string;
  topics: xdr.ScVal[];
  data: xdr.ScVal;
}

/** A SEP-41 token event the pipeline turns into movements and allowances. */
export type TokenEvent =
  | {
      kind: "transfer" | "mint" | "burn" | "clawback";
      contract: string;
      from: string;
      to: string;
      amount: bigint;
      /** For a Stellar Asset Contract: the classic asset it claims to wrap (`native`, `CODE:ISSUER`). */
      claims: string | null;
    }
  | {
      kind: "approve";
      contract: string;
      from: string;
      spender: string;
      amount: bigint;
      expirationLedger: number | null;
    };

/**
 * Caps on the authorisation tree read from client-supplied XDR: far above the detector
 * thresholds, they only stop a crafted tree from costing unbounded work per request.
 */
const MAX_DEPTH = 64;
const MAX_NODES = 5_000;

export function sorobanCall(op: OperationRecord): SorobanCall | null {
  if (op.type !== "invokeHostFunction") return null;
  const f = op.func;
  if (f.type !== "hostFunctionTypeInvokeContract") return null;
  const ic = f.invokeContract;
  const contract = scAddress(ic.contractAddress);
  if (contract === null) return null;
  return { contract, fn: String(ic.functionName), args: [...ic.args] };
}

export function authEntries(op: OperationRecord): AuthEntry[] {
  if (op.type !== "invokeHostFunction") return [];
  return (op.auth ?? []).map(authEntry);
}

function authEntry(e: xdr.SorobanAuthorizationEntry): AuthEntry {
  const c = e.credentials;
  let address: string | null = null;
  let signed = true;
  if (c.type !== "sorobanCredentialsSourceAccount") {
    const creds =
      c.type === "sorobanCredentialsAddressWithDelegates"
        ? c.addressWithDelegates.addressCredentials
        : c.value;
    address = scAddress(creds.address);
    signed = !emptySignature(creds.signature);
  }
  const tree = { contracts: [] as string[], depth: 0, count: 0, truncated: false };
  walk(e.rootInvocation, 0, tree);
  return { address, signed, ...tree };
}

function walk(
  inv: xdr.SorobanAuthorizedInvocation,
  depth: number,
  t: { contracts: string[]; depth: number; count: number; truncated: boolean },
): void {
  if (depth > MAX_DEPTH || t.count >= MAX_NODES) {
    t.truncated = true;
    return;
  }
  t.count++;
  t.depth = Math.max(t.depth, depth);
  const fn = inv.function;
  if (fn.type === "sorobanAuthorizedFunctionTypeContractFn") {
    const id = scAddress(fn.contractFn.contractAddress);
    if (id !== null && !t.contracts.includes(id)) t.contracts.push(id);
  }
  for (const sub of inv.subInvocations) walk(sub, depth + 1, t);
}

function emptySignature(sig: xdr.ScVal): boolean {
  if (sig.type === "scvVoid") return true;
  if (sig.type === "scvVec") return (sig.vec ?? []).length === 0;
  return false;
}

/**
 * The transaction with every authorisation removed, for a recording-mode simulation: the
 * entries a check sees are usually unsigned (the signer signs after the check), and an
 * enforcing simulation fails on them with Error(Auth, InvalidAction). Recording mode
 * runs the same calls and emits the same events; the entries are judged separately.
 */
export function withoutAuth(tx: Transaction, passphrase: string): Transaction {
  // A Soroban transaction has exactly one operation.
  const op = tx.operations[0];
  if (tx.operations.length !== 1 || op?.type !== "invokeHostFunction" || !op.auth?.length)
    return tx;
  const b = TransactionBuilder.cloneFrom(tx, { networkPassphrase: passphrase });
  b.clearOperations();
  b.addOperation(
    Operation.invokeHostFunction({
      func: op.func,
      auth: [],
      ...(op.source ? { source: op.source } : {}),
    }),
  );
  return b.build();
}

/** SEP-41 events (CAP-46-6 Stellar Asset Contract and any token that follows it). */
export function tokenEvent(e: ContractEvent): TokenEvent | null {
  const name = symbol(e.topics[0]);
  if (name === null) return null;
  switch (name) {
    case "transfer": {
      const from = addressOf(e.topics[1]);
      const to = addressOf(e.topics[2]);
      const amount = amountOf(e.data);
      if (from === null || to === null || amount === null) return null;
      return { kind: name, contract: e.contract, from, to, amount, claims: sacName(e.topics[3]) };
    }
    case "mint": {
      // SAC (protocol 23+): mint(to, sep0011_asset); older tokens: mint(admin, to).
      const to = addressOf(
        e.topics.length >= 3 && !isString(e.topics[2]) ? e.topics[2] : e.topics[1],
      );
      const amount = amountOf(e.data);
      if (to === null || amount === null) return null;
      return {
        kind: name,
        contract: e.contract,
        from: "",
        to,
        amount,
        claims: sacName(e.topics.at(-1)),
      };
    }
    case "burn":
    case "clawback": {
      // burn(from) · clawback(from) (SAC, protocol 23+) or clawback(admin, from).
      const from = addressOf(
        e.topics.length >= 3 && !isString(e.topics[2]) ? e.topics[2] : e.topics[1],
      );
      const amount = amountOf(e.data);
      if (from === null || amount === null) return null;
      return {
        kind: name,
        contract: e.contract,
        from,
        to: "",
        amount,
        claims: sacName(e.topics.at(-1)),
      };
    }
    case "approve": {
      const from = addressOf(e.topics[1]);
      const spender = addressOf(e.topics[2]);
      // data: [amount, expiration_ledger]
      let amount: bigint | null = null;
      let expirationLedger: number | null = null;
      if (e.data.type === "scvVec") {
        const v = e.data.vec ?? [];
        amount = v[0] ? amountOf(v[0]) : null;
        expirationLedger = v[1]?.type === "scvU32" ? Number(v[1].u32) : null;
      } else amount = amountOf(e.data);
      if (from === null || spender === null || amount === null) return null;
      return { kind: name, contract: e.contract, from, spender, amount, expirationLedger };
    }
    default:
      return null;
  }
}

/** `approve(from, spender, amount, expiration_ledger)` read from the call itself. */
export function approveCall(call: SorobanCall): Extract<TokenEvent, { kind: "approve" }> | null {
  if (call.fn !== "approve" || call.args.length < 4) return null;
  const from = addressOf(call.args[0]);
  const spender = addressOf(call.args[1]);
  const amount = amountOf(call.args[2] as xdr.ScVal);
  const exp = call.args[3];
  if (from === null || spender === null || amount === null) return null;
  return {
    kind: "approve",
    contract: call.contract,
    from,
    spender,
    amount,
    expirationLedger: exp?.type === "scvU32" ? Number(exp.u32) : null,
  };
}

// ------------------------------------------------------------------ ScVal helpers

export function scAddress(a: xdr.ScAddress): string | null {
  try {
    const s = Address.fromScAddress(a).toString();
    return StrKey.isValidEd25519PublicKey(s) || StrKey.isValidContract(s) ? s : null;
  } catch {
    return null;
  }
}

function addressOf(v: xdr.ScVal | undefined): string | null {
  if (v?.type !== "scvAddress") return null;
  return scAddress(v.address);
}

function symbol(v: xdr.ScVal | undefined): string | null {
  if (v?.type === "scvSymbol") return String(v.sym);
  return null;
}

function isString(v: xdr.ScVal | undefined): boolean {
  return v?.type === "scvString";
}

/** The SEP-11 name a SAC event carries as its last topic: `native` or `CODE:ISSUER`. */
function sacName(v: xdr.ScVal | undefined): string | null {
  if (v?.type !== "scvString") return null;
  const s = String(scValToNative(v));
  return s === "native" || /^[A-Za-z0-9]{1,12}:G[A-Z2-7]{55}$/.test(s) ? s : null;
}

/**
 * A token amount: i128 (SEP-41), or since CAP-67 a map whose `amount` is the i128 (the
 * transfer carries a muxed id beside it). Negative or other shapes: not an amount.
 */
function amountOf(v: xdr.ScVal): bigint | null {
  let val: unknown;
  try {
    val = scValToNative(v);
  } catch {
    return null;
  }
  if (val !== null && typeof val === "object" && "amount" in val) {
    val = (val as { amount: unknown }).amount;
  }
  return typeof val === "bigint" && val >= 0n ? val : null;
}
