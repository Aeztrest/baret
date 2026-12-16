import {
  type Account,
  type Keypair,
  rpc,
  StrKey,
  type Transaction,
  TransactionBuilder,
  type xdr,
} from "@stellar/stellar-sdk";
import { entryAddress, signWalletEntry } from "./smart-wallet.js";

/**
 * Building, authorising and sending one Soroban call (T3.3). Ported from the legacy
 * `spend-policy.ts`, with the two lessons its first mainnet run taught kept as rules:
 * the fee is set here, not by a client that may add the resource fee twice, and the bid
 * is generous because the network charges the clearing rate, not the bid.
 */

export interface StellarNet {
  /** CAIP-2, `stellar:testnet` or `stellar:pubnet`. */
  chain: string;
  passphrase: string;
  server: rpc.Server;
}

export interface SendOptions {
  /** Build and simulate, report the fee, send nothing. */
  dryRun?: boolean;
  /** Called with every transaction's label and fee before it is sent (or skipped). */
  onFee?: (info: { label: string; fee: bigint; resourceFee: bigint }) => void;
}

/** A wallet signer that authorises the call for the wallet (`C…`). */
export interface WalletAuth {
  wallet: string;
  key: Keypair;
}

export interface Sent {
  hash: string;
  ledger: number;
}

const TX_TIMEOUT_SECONDS = 120;
/** Inclusion bid in stroops. Mainnet's median was 200 when 100 left a deploy unincluded. */
const INCLUSION_FEE_STROOPS = 10_000;
/** The most a transaction may bid above its resource fee (0.1 XLM). */
export const MAX_INCLUSION_BID = 1_000_000n;
/** How long a wallet signature stays valid: about five minutes of ledgers. */
export const AUTH_VALID_LEDGERS = 60;

/**
 * Simulates the call, signs the wallet's authorisations with `auth`, simulates again
 * with them (the first run could not see what `__check_auth` reads, so its footprint
 * misses the signer entries and the transaction would trap on chain), then sends it
 * signed by `source`. Returns null in a dry run.
 *
 * `build(auth)` makes the operation with the given authorisation entries.
 */
export async function sendSoroban(
  net: StellarNet,
  label: string,
  source: Keypair,
  build: (auth: xdr.SorobanAuthorizationEntry[]) => xdr.Operation,
  auth: WalletAuth | null,
  opts: SendOptions = {},
): Promise<Sent | null> {
  const account = await net.server.getAccount(source.publicKey());
  const recorded = await simulate(net, label, txOf(net, account, build([])));
  const entries = recorded.result?.auth ?? [];

  let tx = txOf(net, account, build(entries));
  let sim = recorded;
  const foreign = entries.map(entryAddress).filter((a) => a !== null && a !== auth?.wallet);
  if (foreign.length > 0) {
    throw new Error(
      `${label}: needs a signature from ${foreign.join(", ")}, which this tool does not hold`,
    );
  }
  if (auth && entries.some((e) => entryAddress(e) === auth.wallet)) {
    const { sequence } = await net.server.getLatestLedger();
    const signed = await Promise.all(
      entries.map((e) =>
        entryAddress(e) === auth.wallet
          ? signWalletEntry(e, auth.key, sequence + AUTH_VALID_LEDGERS, net.passphrase)
          : e,
      ),
    );
    tx = txOf(net, account, build(signed));
    sim = await simulate(net, label, tx);
  }

  const ready = rpc.assembleTransaction(tx, sim).build();
  const resourceFee = resourceFeeOf(ready);
  const fee = BigInt(ready.fee);
  opts.onFee?.({ label, fee, resourceFee });
  if (fee - resourceFee > MAX_INCLUSION_BID) {
    throw new Error(`${label}: bid ${fee} stroops is more than 0.1 XLM above its resource fee`);
  }
  if (opts.dryRun) return null;

  ready.sign(source);
  return submit(net, label, ready);
}

/** Sends a signed transaction and waits until it is in a ledger; throws when it failed. */
export async function submit(net: StellarNet, label: string, tx: Transaction): Promise<Sent> {
  const sent = await net.server.sendTransaction(tx);
  if (sent.status === "ERROR") {
    throw new Error(`${label}: rejected by the network (tx ${sent.hash})`);
  }
  // Past the validity window, so NOT_FOUND means it expired, not that it is pending.
  const final = await net.server.pollTransaction(sent.hash, {
    attempts: TX_TIMEOUT_SECONDS + 15,
  });
  if (final.status !== "SUCCESS") {
    throw new Error(`${label}: ${final.status} on chain (tx ${sent.hash})`);
  }
  return { hash: sent.hash, ledger: final.ledger };
}

/** Runs a read-only call and returns its value. */
export async function readSoroban(
  net: StellarNet,
  label: string,
  source: Account,
  op: xdr.Operation,
): Promise<xdr.ScVal> {
  const sim = await simulate(net, label, txOf(net, source, op));
  const retval = sim.result?.retval;
  if (!retval) throw new Error(`${label}: the call returned nothing`);
  return retval;
}

export function txOf(net: StellarNet, account: Account, op: xdr.Operation): Transaction {
  // A copy: building increments the account's sequence number.
  const source = new (account.constructor as typeof Account)(
    account.accountId(),
    account.sequenceNumber(),
  );
  return new TransactionBuilder(source, {
    fee: String(INCLUSION_FEE_STROOPS),
    networkPassphrase: net.passphrase,
  })
    .addOperation(op)
    .setTimeout(TX_TIMEOUT_SECONDS)
    .build();
}

export async function simulate(
  net: StellarNet,
  label: string,
  tx: Transaction,
): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
  const sim = await net.server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new SorobanRefusal(label, firstLine(sim.error), contractErrors(sim.events ?? []));
  }
  if (rpc.Api.isSimulationRestore(sim)) {
    throw new Error(`${label}: touches archived entries; restore them first`);
  }
  return sim;
}

export function resourceFeeOf(tx: Transaction): bigint {
  const env = tx.toEnvelope();
  const ext = env.type === "envelopeTypeTx" ? env.v1.tx.ext : null;
  if (ext?.type !== "sorobanData")
    throw new Error("a Soroban transaction carries its resource fee");
  return BigInt(ext.sorobanData.resourceFee.toString());
}

function firstLine(error: string): string {
  return (error.split("\n")[0] ?? error).slice(0, 300);
}

/** A contract's own error code, raised during a simulation. */
export interface ContractError {
  contract: string;
  code: number;
}

/**
 * A call the network refused in simulation: nothing was sent. The host error alone is
 * often generic (a wallet refusing a signature surfaces as `Error(Auth, InvalidAction)`);
 * `contractErrors` holds the codes the contracts underneath raised, in order, so the
 * caller can say which rule refused it.
 */
export class SorobanRefusal extends Error {
  constructor(
    readonly label: string,
    readonly hostError: string,
    readonly contractErrors: ContractError[],
  ) {
    const codes = contractErrors.map((e) => `#${e.code} in ${e.contract}`).join(", ");
    super(`${label}: refused in simulation: ${hostError}${codes ? ` (${codes})` : ""}`);
    this.name = "SorobanRefusal";
  }
}

/** The contract error codes among a simulation's diagnostic events, each where it began. */
export function contractErrors(events: readonly xdr.DiagnosticEvent[]): ContractError[] {
  const out: ContractError[] = [];
  for (const { event } of events) {
    if (event.body.type !== "v0" || !event.contractId) continue;
    const [topic, error] = event.body.v0.topics;
    if (topic?.type !== "scvSymbol" || topic.sym.toString() !== "error") continue;
    if (error?.type !== "scvError" || error.error.type !== "sceContract") continue;
    const contract = StrKey.encodeContract(Buffer.from(event.contractId.toBytes()));
    const code = error.error.contractCode;
    // A contract that calls another re-raises its callee's error as its own: the first
    // contract to raise a code is where it came from.
    if (!out.some((e) => e.code === code)) out.push({ contract, code });
  }
  return out;
}
