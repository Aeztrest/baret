import { getChain } from "@baret/chains";
import { type PaymentRequirements, parseCaip19 } from "@baret/core";
import {
  Account,
  Address,
  Asset,
  Keypair,
  nativeToScVal,
  Operation,
  rpc,
  StrKey,
  type Transaction,
  TransactionBuilder,
  type xdr,
} from "@stellar/stellar-sdk";
import { PASSPHRASES } from "../engine/decode.js";
import { type ContractEvent, tokenEvent } from "../engine/soroban.js";
import {
  AUTH_VALID_LEDGERS,
  MAX_INCLUSION_BID,
  resourceFeeOf,
  type StellarNet,
  simulate,
  submit,
  txOf,
} from "./send.js";
import { entryAddress, signWalletEntry } from "./smart-wallet.js";
import type { StellarChain } from "./spend-policy.js";

/**
 * The Stellar half of `@baret/agent-kit`'s agent wallet (T3.5): the agent's Ed25519 key,
 * and optionally the passkey smart wallet (C…) that key is a limited signer of, under
 * `MerchantSpendPolicy`. Its shape is agent-kit's `ChainWallet` and `X402Wallet`, matched
 * structurally so this package does not depend on agent-kit.
 *
 * Every call is an unsigned transaction whose source is the agent's key (the agent pays
 * its own fee): those bytes are what Baret checks, and what is signed only after Baret
 * clears them. A payment out of the smart wallet carries the wallet's authorisation entry
 * unsigned until then; Baret predicts the policy's answer from the transaction's source,
 * which is why the source is the agent's key and not a placeholder.
 */

/** An unsigned transaction (base64 envelope) whose source is the agent's key. */
export interface StellarCall {
  xdr: string;
}

export interface StellarWalletOptions {
  chain: StellarChain;
  key: Keypair;
  rpcUrl: string;
  /**
   * The smart wallet (C…) the key signs for. Its payments and x402 go out of it, and it
   * is the account Baret protects; without it the account is the key's own G… account.
   */
  smartWallet?: string;
}

/** One entry of a 402 answer's `accepts` for the Stellar "exact" scheme (x402 v2). */
export interface StellarX402Accept {
  scheme: string;
  network: string;
  amount: string;
  /** The token contract (C…), usually the USDC Stellar Asset Contract. */
  asset: string;
  payTo: string;
  maxTimeoutSeconds?: number;
  extra?: { areFeesSponsored?: boolean };
}

export interface StellarX402Offer {
  accept: StellarX402Accept;
  requirements: PaymentRequirements;
}

/** The reference facilitator's estimate of a ledger's length, for a payment's expiry. */
const LEDGER_SECONDS = 5;
const DEFAULT_X402_TIMEOUT = 60;
const MAX_X402_VALIDITY = 600;

/** The agent's key from its secret seed (S…); throws on anything else. */
export function agentKey(secret: string): Keypair {
  if (!StrKey.isValidEd25519SecretSeed(secret)) throw new Error("not a Stellar S… secret seed");
  return Keypair.fromSecret(secret);
}

/** The network's USDC Stellar Asset Contract, from the chain registry; null: none listed. */
export function usdcContract(chain: StellarChain): string | null {
  const id = getChain(chain)?.usdc?.id;
  const ref = id ? parseCaip19(id)?.assetReference : undefined;
  if (!ref) return null;
  const [code, issuer] = ref.split("-");
  return new Asset(code as string, issuer).contractId(PASSPHRASES[chain] as string);
}

/**
 * The entry of `accepts` this wallet can pay with the Stellar "exact" scheme, or null.
 * The scheme needs the facilitator to pay the fee (`extra.areFeesSponsored`). USDC by its
 * contract is named the way Baret's policies list it (`asset:USDC-…`); any other token
 * is `sep41:C…`.
 */
export function stellarX402Offer(
  chain: StellarChain,
  accepts: readonly unknown[],
): StellarX402Offer | null {
  for (const raw of accepts) {
    const a = raw as Partial<StellarX402Accept> | null;
    if (a?.scheme !== "exact" || a.network !== chain) continue;
    if (a.extra?.areFeesSponsored !== true) continue;
    if (typeof a.amount !== "string" || !/^[1-9]\d*$/.test(a.amount)) continue;
    if (typeof a.asset !== "string" || !StrKey.isValidContract(a.asset)) continue;
    if (typeof a.payTo !== "string" || !isAddress(a.payTo)) continue;
    const usdc = getChain(chain)?.usdc?.id;
    return {
      accept: a as StellarX402Accept,
      requirements: {
        scheme: "exact",
        network: chain,
        payTo: a.payTo,
        asset: usdc && a.asset === usdcContract(chain) ? usdc : `${chain}/sep41:${a.asset}`,
        amount: a.amount,
      },
    };
  }
  return null;
}

/** What the chain says about a seller's settlement transaction (agent-kit's SettlementCheck). */
export type StellarSettlementCheck =
  | { status: "confirmed"; amount: string }
  | { status: "pending" }
  | { status: "mismatch"; reason: string; amount?: string }
  | { status: "unavailable"; reason: string };

/** The part of the RPC the settlement check reads. */
export interface SettlementRpc {
  getTransaction(hash: string): Promise<rpc.Api.GetTransactionResponse>;
}

/**
 * Reads an x402 settlement on Stellar (TB.24d-1): the transaction the seller's receipt
 * names must have succeeded and its `transfer` events on the asset's contract, from the
 * payer to `payTo`, must sum to exactly the amount. Never throws.
 */
export async function stellarSettlement(
  server: SettlementRpc,
  payer: string,
  accept: { asset: string; payTo: string; amount: string },
  transaction: string,
): Promise<StellarSettlementCheck> {
  if (!/^[0-9a-fA-F]{64}$/.test(transaction)) {
    return { status: "mismatch", reason: "the receipt names no transaction hash" };
  }
  let res: rpc.Api.GetTransactionResponse;
  try {
    res = await server.getTransaction(transaction.toLowerCase());
  } catch (err) {
    return { status: "unavailable", reason: (err as Error).message.slice(0, 200) };
  }
  if (res.status === rpc.Api.GetTransactionStatus.NOT_FOUND) return { status: "pending" };
  if (res.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    return { status: "mismatch", reason: "the transaction failed" };
  }
  const events: ContractEvent[] = [];
  for (const ev of res.events.contractEventsXdr.flat()) {
    if (!ev.contractId || ev.body.type !== "v0") continue;
    events.push({
      contract: StrKey.encodeContract(Buffer.from(ev.contractId.value)),
      topics: [...ev.body.v0.topics],
      data: ev.body.v0.data,
    });
  }
  return settledBy(events, payer, accept);
}

/** The sum of the asset's transfers from the payer to `payTo` in `events`, judged. */
export function settledBy(
  events: readonly ContractEvent[],
  payer: string,
  accept: { asset: string; payTo: string; amount: string },
): StellarSettlementCheck {
  let paid = 0n;
  for (const e of events) {
    const t = tokenEvent(e);
    if (t?.kind !== "transfer" || t.contract !== accept.asset) continue;
    if (t.from === payer && t.to === accept.payTo) paid += t.amount;
  }
  const amount = paid.toString();
  if (paid === 0n) {
    return { status: "mismatch", reason: "the transaction moved nothing from the payer to payTo" };
  }
  if (paid !== BigInt(accept.amount)) {
    return {
      status: "mismatch",
      reason: `the transaction moved ${amount}, not ${accept.amount}`,
      amount,
    };
  }
  return { status: "confirmed", amount };
}

export function stellarWallet(o: StellarWalletOptions) {
  const known = PASSPHRASES[o.chain];
  if (!known) throw new Error(`${o.chain} is not a Stellar network`);
  const passphrase: string = known;
  if (o.smartWallet !== undefined && !StrKey.isValidContract(o.smartWallet)) {
    throw new Error("the smart wallet must be a C… contract address");
  }
  const net: StellarNet = {
    chain: o.chain,
    passphrase,
    server: new rpc.Server(o.rpcUrl, { allowHttp: o.rpcUrl.startsWith("http://") }),
  };
  const agent = o.key.publicKey();
  const address = o.smartWallet ?? agent;

  /**
   * A token transfer out of the wallet (or the key's own account), simulated in
   * recording mode and assembled: the authorisation entries it needs are in it, unsigned.
   */
  async function transfer(p: { token: string; to: string; amount: bigint }): Promise<StellarCall> {
    if (p.amount <= 0n) throw new Error("the amount must be more than zero");
    if (!StrKey.isValidContract(p.token)) throw new Error("the token must be a C… contract");
    if (!isAddress(p.to)) throw new Error("the payee must be a G… or C… address");
    const op = Operation.invokeContractFunction({
      contract: p.token,
      function: "transfer",
      args: [
        new Address(address).toScVal(),
        new Address(p.to).toScVal(),
        nativeToScVal(p.amount, { type: "i128" }),
      ],
    });
    const tx = txOf(net, await net.server.getAccount(agent), op);
    const sim = await simulate(net, "transfer", tx);
    return { xdr: rpc.assembleTransaction(tx, sim).build().toXDR() };
  }

  /**
   * Signs the smart wallet's authorisation entries in the call (valid until
   * `validUntilLedger`), then simulates again (the first run could not see what
   * `__check_auth` reads) and assembles. The envelope stays unsigned. An entry for any
   * other address is refused: this wallet cannot sign it.
   */
  async function authorise(call: StellarCall, validUntilLedger?: number): Promise<Transaction> {
    const tx = parse(call.xdr);
    const op = tx.operations[0];
    if (tx.operations.length !== 1 || op?.type !== "invokeHostFunction") return tx;
    const entries = op.auth ?? [];
    const named = entries.map(entryAddress);
    const foreign = named.filter((a) => a !== null && a !== o.smartWallet);
    if (foreign.length > 0) throw new Error(`needs a signature from ${foreign.join(", ")}`);
    if (!named.includes(o.smartWallet ?? null) || o.smartWallet === undefined) return tx;

    const until =
      validUntilLedger ?? (await net.server.getLatestLedger()).sequence + AUTH_VALID_LEDGERS;
    const signed: xdr.SorobanAuthorizationEntry[] = await Promise.all(
      entries.map((e) =>
        entryAddress(e) === o.smartWallet ? signWalletEntry(e, o.key, until, passphrase) : e,
      ),
    );
    // Rebuilt at the inclusion bid alone: assembling adds the resource fee again.
    const bid = BigInt(tx.fee) - (hasSorobanData(tx) ? resourceFeeOf(tx) : 0n);
    const sequence = (BigInt(tx.sequence) - 1n).toString();
    const builder = new TransactionBuilder(new Account(tx.source, sequence), {
      fee: bid.toString(),
      networkPassphrase: passphrase,
      ...(tx.timeBounds ? { timebounds: tx.timeBounds } : {}),
    }).addOperation(Operation.invokeHostFunction({ func: op.func, auth: signed }));
    const unsigned = builder.build();
    const sim = await simulate(net, "authorisation", unsigned);
    const ready = rpc.assembleTransaction(unsigned, sim).build();
    if (BigInt(ready.fee) - resourceFeeOf(ready) > MAX_INCLUSION_BID) {
      throw new Error("the transaction bids more than 0.1 XLM above its resource fee");
    }
    return ready;
  }

  function parse(raw: string): Transaction {
    const tx = TransactionBuilder.fromXDR(raw, passphrase);
    if ("innerTransaction" in tx) throw new Error("a fee bump is not the agent's to sign");
    if (tx.source !== agent)
      throw new Error(`the transaction's source must be the agent's key ${agent}`);
    return tx;
  }

  return {
    chain: o.chain,
    address,
    account: `${o.chain}:${address}`,
    /** The agent's own key (G…): the transaction's source and fee payer. */
    agent,
    transfer,
    callRequest: (call: StellarCall) => ({ kind: "transaction" as const, xdr: call.xdr }),
    async sign(call: StellarCall): Promise<string> {
      const tx = await authorise(call);
      tx.sign(o.key);
      return tx.toXDR();
    },
    async send(raw: string): Promise<string> {
      return (await submit(net, "transaction", parse(raw))).hash;
    },
    x402: {
      offer: (accepts: readonly unknown[]) => stellarX402Offer(o.chain, accepts),
      settled: (offer: StellarX402Offer, transaction: string) =>
        stellarSettlement(net.server, address, offer.accept, transaction),
      async authorize(offer: StellarX402Offer, _now: number) {
        if (o.smartWallet === undefined) {
          // The facilitator takes only address credentials; a payment out of the
          // transaction's own source would carry source-account credentials.
          throw new Error("x402 on Stellar pays out of a smart wallet: none is set");
        }
        const call = await transfer({
          token: offer.accept.asset,
          to: offer.accept.payTo,
          amount: BigInt(offer.accept.amount),
        });
        return {
          request: { kind: "transaction" as const, xdr: call.xdr },
          async sign() {
            const { sequence } = await net.server.getLatestLedger();
            // At most ten minutes whatever the 402 asks (agent-kit X402_MAX_VALIDITY_SECONDS).
            const asked = offer.accept.maxTimeoutSeconds;
            const timeout =
              asked !== undefined && Number.isFinite(asked) && asked > 0
                ? Math.min(asked, MAX_X402_VALIDITY)
                : DEFAULT_X402_TIMEOUT;
            const until = sequence + Math.ceil(timeout / LEDGER_SECONDS);
            // The facilitator rebuilds the transaction with its own source and fee.
            return { transaction: (await authorise(call, until)).toXDR() };
          },
        };
      },
    },
  };
}

export type StellarWallet = ReturnType<typeof stellarWallet>;

function isAddress(s: string): boolean {
  return StrKey.isValidEd25519PublicKey(s) || StrKey.isValidContract(s);
}

function hasSorobanData(tx: Transaction): boolean {
  const env = tx.toEnvelope();
  return env.type === "envelopeTypeTx" && env.v1.tx.ext.type === "sorobanData";
}
