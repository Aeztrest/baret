import { getChain, x402Facilitator } from "@baret/chains";
import type { Caip2, Caip19, PaymentRequirements } from "@baret/core";
import {
  type Address,
  createPublicClient,
  encodeFunctionData,
  getAddress,
  type Hex,
  http,
  isAddress,
  keccak256,
  parseAbi,
  recoverTypedDataAddress,
  stringToHex,
  type TransactionSerializable,
  toHex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { uptoEip3009Proxy, uptoNonce } from "../upto-eip3009.js";

/**
 * The EVM half of an agent's wallet (`@baret/agent-kit` holds the chain-agnostic half).
 * Ported from Metropolis `@baret/agent-kit` (agent-wallet.ts, signer.ts, x402.ts, abi.ts),
 * which was Monad-only: the chain is now a CAIP-2 id and every request is the v2
 * `/v1/analyze` body. Nothing here asks Baret: the caller does, and signs only on its answer.
 */

/** A call the agent wants to make. */
export interface EvmCall {
  to: Address;
  data?: Hex;
  value?: bigint;
}

/** An EIP-712 message, as `eth_signTypedData_v4` takes it (without EIP712Domain in `types`). */
export interface TypedMessage {
  domain: Record<string, unknown>;
  types: Record<string, { name: string; type: string }[]>;
  primaryType: string;
  message: Record<string, unknown>;
}

/** Whatever holds the agent's key. It is only asked about what Baret cleared. */
export interface EvmSigner {
  readonly address: Address;
  /** The signed, serialized transaction, ready to broadcast. */
  signTransaction(tx: TransactionSerializable): Promise<Hex>;
  signTypedData(typed: TypedMessage): Promise<Hex>;
}

/** A key held in memory: for tests and local runs. A deployed agent keeps its key elsewhere. */
export function localSigner(privateKey: Hex): EvmSigner {
  const account = privateKeyToAccount(privateKey);
  return {
    address: account.address,
    signTransaction: (tx) => account.signTransaction(tx),
    signTypedData: (typed) => account.signTypedData(typed as never),
  };
}

/** The chain reads and the broadcast the wallet needs; replaceable in tests. */
export interface EvmChainClient {
  /** Fills in nonce, gas limit and fees for a call from `from`. */
  prepare(from: Address, call: EvmCall): Promise<TransactionSerializable>;
  send(raw: Hex): Promise<Hex>;
  /** A mined transaction's status and logs; null while it is not mined. Optional for fakes. */
  receipt?(hash: Hex): Promise<EvmReceipt | null>;
}

export interface EvmReceipt {
  status: "success" | "reverted";
  /** Who sent the transaction. */
  from?: Address;
  logs: { address: Address; topics: readonly Hex[]; data: Hex }[];
}

export function chainIdOf(chain: Caip2): number {
  const m = /^eip155:(\d+)$/.exec(chain);
  if (!m) throw new Error(`${chain} is not an EVM chain`);
  return Number(m[1]);
}

/** An RPC client for `prepare` and `send`. */
export function rpcClient(rpcUrl: string, chain: Caip2): EvmChainClient {
  const chainId = chainIdOf(chain);
  const client = createPublicClient({ transport: http(rpcUrl) });
  return {
    async prepare(from, call) {
      const request = { account: from, to: call.to, data: call.data, value: call.value ?? 0n };
      const [nonce, gas, fees] = await Promise.all([
        client.getTransactionCount({ address: from, blockTag: "pending" }),
        client.estimateGas(request),
        client.estimateFeesPerGas(),
      ]);
      return {
        chainId,
        type: "eip1559",
        to: call.to,
        data: call.data ?? "0x",
        value: call.value ?? 0n,
        nonce,
        // Some chains (Monad) charge for the whole limit, so the margin stays small.
        gas: (gas * 110n) / 100n,
        maxFeePerGas: fees.maxFeePerGas,
        maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
      };
    },
    send: (raw) => client.sendRawTransaction({ serializedTransaction: raw }),
    async receipt(hash) {
      try {
        const r = await client.getTransactionReceipt({ hash });
        return {
          status: r.status,
          from: r.from,
          logs: r.logs.map((l) => ({ address: l.address, topics: l.topics, data: l.data })),
        };
      } catch (err) {
        if ((err as Error).name === "TransactionReceiptNotFoundError") return null;
        throw err;
      }
    },
  };
}

// ---------------------------------------------------------------------------
// x402 settlement, read on chain (TB.24d): the seller's receipt names a transaction; it
// settled the payment only if that transaction moved the asset from the payer to `payTo`.

/** What the chain says about a seller's settlement transaction. */
/**
 * The account that sent the settlement, and the x402 facilitator it is known as
 * (`packages/chains/facilitators`, TB.24d-2); null: on no list. That is not a fault: a
 * seller may settle its own payments.
 */
export interface SettledBy {
  account: string;
  facilitator: string | null;
}

export type SettlementCheck =
  | { status: "confirmed"; amount: string; settledBy?: SettledBy }
  | { status: "pending" }
  | { status: "mismatch"; reason: string; amount?: string; settledBy?: SettledBy }
  | { status: "unavailable"; reason: string };

/** The EIP-3009 upto proxy's `Settled`: token, payer and payee indexed; nonce, amount, refund. */
const SETTLED_TOPIC = keccak256(
  stringToHex("Settled(address,address,address,bytes32,uint256,uint256)"),
);
const TRANSFER_TOPIC = keccak256(stringToHex("Transfer(address,address,uint256)"));

export async function evmSettlement(
  client: EvmChainClient,
  payer: Address,
  requirements: PaymentRequirements,
  transaction: string,
  /** upto: what the seller says it charged; checked against the chain, never above the ceiling. */
  charged?: string,
): Promise<SettlementCheck> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(transaction)) {
    return { status: "mismatch", reason: "the receipt names no transaction hash" };
  }
  if (!client.receipt) return { status: "unavailable", reason: "no RPC to read the chain" };
  const token = /\/erc20:(0x[0-9a-fA-F]{40})$/.exec(requirements.asset)?.[1];
  if (!token) return { status: "unavailable", reason: "the asset is not an ERC-20" };
  let r: EvmReceipt | null;
  try {
    r = await client.receipt(transaction as Hex);
  } catch (err) {
    return { status: "unavailable", reason: (err as Error).message.slice(0, 200) };
  }
  if (!r) return { status: "pending" };
  const by = r.from
    ? {
        settledBy: {
          account: r.from,
          facilitator: x402Facilitator(requirements.network, r.from),
        },
      }
    : {};
  return { ...judged(r, token, payer, requirements, charged), ...by };
}

function judged(
  r: EvmReceipt,
  token: string,
  payer: Address,
  requirements: PaymentRequirements,
  charged: string | undefined,
): Extract<SettlementCheck, { status: "confirmed" | "mismatch" }> {
  if (r.status !== "success") return { status: "mismatch", reason: "the transaction reverted" };
  const topicOf = (a: string) => `0x${a.slice(2).toLowerCase().padStart(64, "0")}`;
  let paid = 0n;
  const proxy = uptoEip3009Proxy(getChain(requirements.network) ?? {});
  for (const l of r.logs) {
    // upto through EIP-3009: the ceiling goes to the proxy and comes back but for the
    // charge, so the payment is what the proxy says it settled.
    if (
      proxy !== null &&
      requirements.scheme === "upto" &&
      l.address.toLowerCase() === proxy.toLowerCase() &&
      l.topics[0] === SETTLED_TOPIC &&
      l.topics[1]?.toLowerCase() === topicOf(token) &&
      l.topics[2]?.toLowerCase() === topicOf(payer) &&
      l.topics[3]?.toLowerCase() === topicOf(requirements.payTo)
    ) {
      paid += BigInt(`0x${l.data.slice(66, 130)}`);
    }
    if (
      l.address.toLowerCase() === token.toLowerCase() &&
      l.topics[0] === TRANSFER_TOPIC &&
      l.topics[1]?.toLowerCase() === topicOf(payer) &&
      l.topics[2]?.toLowerCase() === topicOf(requirements.payTo)
    ) {
      paid += BigInt(l.data);
    }
  }
  const amount = paid.toString();
  if (paid === 0n) {
    return { status: "mismatch", reason: "the transaction moved nothing from the payer to payTo" };
  }
  if (requirements.scheme === "upto") {
    if (paid > BigInt(requirements.amount)) {
      return {
        status: "mismatch",
        reason: `the transaction moved ${amount}, above the ceiling`,
        amount,
      };
    }
    if (charged !== undefined && paid !== BigInt(charged)) {
      return {
        status: "mismatch",
        reason: `the transaction moved ${amount}, the seller says ${charged}`,
        amount,
      };
    }
    return { status: "confirmed", amount };
  }
  if (paid !== BigInt(requirements.amount)) {
    return {
      status: "mismatch",
      reason: `the transaction moved ${amount}, not ${requirements.amount}`,
      amount,
    };
  }
  return { status: "confirmed", amount };
}

// ---------------------------------------------------------------------------
// x402 "exact": an EIP-3009 TransferWithAuthorization on the token.

/**
 * The x402 v1 network names some servers still send instead of a CAIP-2 id. Only chains
 * Baret serves; a 402 naming any other network is not paid.
 */
const X402_V1_NAMES: Readonly<Record<string, string>> = {
  "eip155:10143": "monad-testnet",
  "eip155:143": "monad",
  "eip155:8453": "base",
  "eip155:84532": "base-sepolia",
  "eip155:43114": "avalanche",
  "eip155:137": "polygon",
};

const TRANSFER_WITH_AUTHORIZATION = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
};

/** One entry of a 402 answer's `accepts`, as the server sent it. */
export interface X402Accept {
  scheme: string;
  network: string;
  /** Base units of `asset` (x402 v1 `maxAmountRequired`, v2 `amount`). */
  maxAmountRequired?: string;
  amount?: string;
  payTo: string;
  asset: string;
  maxTimeoutSeconds?: number;
  /** The token's EIP-712 domain name and version; for `upto`, the facilitator and method. */
  extra?: {
    name?: string;
    version?: string;
    facilitatorAddress?: string;
    assetTransferMethod?: string;
  };
}

/** A 402 entry this wallet can pay, read into Baret's terms. */
export interface X402Offer {
  accept: X402Accept;
  requirements: PaymentRequirements;
}

/**
 * The entry of `accepts` this chain can pay, or null. "exact" first: it charges what it
 * names. "upto" (a signed ceiling the seller charges up to, through Permit2 or EIP-3009)
 * only when the caller allows it, the chain file names the method's proxy, and the entry
 * names its facilitator (TB.24e, TB.24e-2).
 */
export function x402Offer(
  chain: Caip2,
  accepts: readonly unknown[],
  allow: { upto?: boolean } = {},
): X402Offer | null {
  return offerOf(chain, accepts, "exact") ?? (allow.upto ? offerOf(chain, accepts, "upto") : null);
}

/** Permit2 and the x402 upto proxy on this chain, from its chain file; null if either is missing. */
export function uptoContracts(chain: Caip2): { permit2: Address; proxy: Address } | null {
  return permit2Contracts(chain, "x402-upto-permit2-proxy");
}

function permit2Contracts(
  chain: Caip2,
  role: "x402-exact-permit2-proxy" | "x402-upto-permit2-proxy",
): { permit2: Address; proxy: Address } | null {
  const known = getChain(chain)?.wellKnown ?? [];
  const permit2 = known.find((w) => w.role === "permit2")?.address;
  const proxy = known.find((w) => w.role === role)?.address;
  if (!permit2 || !proxy || !isAddress(permit2) || !isAddress(proxy)) return null;
  return { permit2: getAddress(permit2), proxy: getAddress(proxy) };
}

function offerOf(
  chain: Caip2,
  accepts: readonly unknown[],
  scheme: "exact" | "upto",
): X402Offer | null {
  const names = new Set([chain, X402_V1_NAMES[chain]].filter(Boolean));
  for (const raw of accepts) {
    const a = raw as Partial<X402Accept> | null;
    if (a?.scheme !== scheme || typeof a.network !== "string" || !names.has(a.network)) {
      continue;
    }
    const method = a.extra?.assetTransferMethod;
    let facilitator: Address | null = null;
    if (scheme === "upto") {
      if (method === "eip3009") {
        const known = getChain(chain);
        // The spec has the 402 name the token's EIP-712 domain: guessing it signs nothing usable.
        if (!known || !uptoEip3009Proxy(known) || !a.extra?.name || !a.extra.version) continue;
      } else if ((method !== undefined && method !== "permit2") || !uptoContracts(chain)) {
        continue;
      }
      const f = a.extra?.facilitatorAddress;
      if (typeof f !== "string" || !isAddress(f)) continue;
      facilitator = getAddress(f);
    } else if (method === "permit2") {
      if (!permit2Contracts(chain, "x402-exact-permit2-proxy")) continue;
    } else if (method !== undefined && method !== "eip3009") {
      // erc7710, transaction-proof: an EIP-3009 signature is not what the seller can settle.
      continue;
    }
    const amount = a.amount ?? a.maxAmountRequired;
    if (typeof amount !== "string" || !/^\d+$/.test(amount)) continue;
    if (typeof a.payTo !== "string" || !isAddress(a.payTo)) continue;
    if (typeof a.asset !== "string" || !isAddress(a.asset)) continue;
    const asset: Caip19 = `${chain}/erc20:${getAddress(a.asset)}`;
    return {
      accept: a as X402Accept,
      requirements: {
        scheme,
        network: chain,
        payTo: getAddress(a.payTo),
        asset,
        amount,
        ...(facilitator ? { facilitatorAddress: facilitator } : {}),
      },
    };
  }
  return null;
}

/**
 * How long an authorization stays valid: what the 402 asks, at most ten minutes
 * (agent-kit's `X402_MAX_VALIDITY_SECONDS`). Longer would let the payee settle it long
 * after the agent moved on.
 */
const MAX_VALIDITY_SECONDS = 600;

function validity(asked: number | undefined): number {
  if (asked === undefined || !Number.isFinite(asked) || asked <= 0) return MAX_VALIDITY_SECONDS;
  return Math.min(Math.floor(asked), MAX_VALIDITY_SECONDS);
}

/** The message an x402 "exact" payment signs, and the `request` Baret checks it as. */
export interface X402Authorization {
  typed: TypedMessage;
  /** The `/v1/analyze` `request` for this message. */
  request: { kind: "typed-data"; typedData: TypedMessage & { signer: Address } };
  /** `upto` through EIP-3009: what its nonce hashes, for the payload and for Baret. */
  salt?: Hex;
}

export function x402Authorization(
  chain: Caip2,
  from: Address,
  offer: X402Offer,
  now: number,
  nonce: Hex = toHex(crypto.getRandomValues(new Uint8Array(32))),
): X402Authorization {
  const { accept, requirements } = offer;
  if (requirements.scheme === "upto" && accept.extra?.assetTransferMethod === "eip3009") {
    return uptoEip3009Authorization(chain, from, offer, now, nonce);
  }
  if (requirements.scheme === "upto" || accept.extra?.assetTransferMethod === "permit2") {
    return permit2Authorization(chain, from, offer, now, nonce);
  }
  const typed: TypedMessage = {
    domain: {
      name: accept.extra?.name ?? "USDC",
      version: accept.extra?.version ?? "2",
      chainId: chainIdOf(chain),
      verifyingContract: getAddress(accept.asset),
    },
    types: TRANSFER_WITH_AUTHORIZATION,
    primaryType: "TransferWithAuthorization",
    message: {
      from,
      to: requirements.payTo,
      value: requirements.amount,
      validAfter: "0",
      validBefore: String(now + validity(accept.maxTimeoutSeconds)),
      nonce,
    },
  };
  return { typed, request: { kind: "typed-data", typedData: { signer: from, ...typed } } };
}

/** The scheme's `payload` for a signed authorization, the same in x402 v1 and v2. */
export function x402Payload(
  typed: TypedMessage,
  signature: Hex,
  from?: Address,
): Record<string, unknown> {
  if (typed.primaryType === "PermitWitnessTransferFrom") {
    // Permit2: the spec's `permit2Authorization`, numbers as decimal strings.
    return { signature, permit2Authorization: { from, ...typed.message } };
  }
  return { signature, authorization: typed.message };
}

/** x402 "upto" through EIP-3009: the ceiling to the proxy, the payee inside the nonce. */
function uptoEip3009Authorization(
  chain: Caip2,
  from: Address,
  offer: X402Offer,
  now: number,
  salt: Hex,
): X402Authorization {
  const { accept, requirements } = offer;
  const proxy = uptoEip3009Proxy(getChain(chain) ?? {});
  const settler = requirements.facilitatorAddress;
  if (!proxy || !settler || !accept.extra?.name || !accept.extra.version) {
    throw new Error(`no x402 upto through EIP-3009 on ${chain}`);
  }
  const chainId = chainIdOf(chain);
  const token = getAddress(accept.asset);
  const typed: TypedMessage = {
    domain: {
      name: accept.extra.name,
      version: accept.extra.version,
      chainId,
      verifyingContract: token,
    },
    types: { ReceiveWithAuthorization: TRANSFER_WITH_AUTHORIZATION.TransferWithAuthorization },
    primaryType: "ReceiveWithAuthorization",
    message: {
      from,
      to: proxy,
      value: requirements.amount,
      // A little in the past, for the facilitator's clock.
      validAfter: String(Math.max(0, now - 60)),
      validBefore: String(now + validity(accept.maxTimeoutSeconds)),
      nonce: uptoNonce({
        chainId,
        token,
        payTo: getAddress(requirements.payTo),
        settler: getAddress(settler),
        salt,
      }),
    },
  };
  return { typed, salt, request: { kind: "typed-data", typedData: { signer: from, ...typed } } };
}

const PERMIT_WITNESS = {
  PermitWitnessTransferFrom: [
    { name: "permitted", type: "TokenPermissions" },
    { name: "spender", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
    { name: "witness", type: "Witness" },
  ],
  TokenPermissions: [
    { name: "token", type: "address" },
    { name: "amount", type: "uint256" },
  ],
};

/** Each proxy's WITNESS_TYPE_STRING (read on chain 2026-12-09, see the engine). */
const WITNESS = {
  exact: [
    { name: "to", type: "address" },
    { name: "validAfter", type: "uint256" },
  ],
  upto: [
    { name: "to", type: "address" },
    { name: "facilitator", type: "address" },
    { name: "validAfter", type: "uint256" },
  ],
};

/**
 * x402 through Permit2: a `PermitWitnessTransferFrom` to the scheme's proxy, to `payTo`,
 * for at most ten minutes. "exact" (for tokens without EIP-3009) moves
 * `requirements.amount`; "upto" at most that, settled only by the facilitator the 402
 * names. The payer must have approved Permit2 for the token.
 */
function permit2Authorization(
  chain: Caip2,
  from: Address,
  offer: X402Offer,
  now: number,
  nonce: Hex,
): X402Authorization {
  const { requirements } = offer;
  const upto = requirements.scheme === "upto";
  const contracts = permit2Contracts(
    chain,
    upto ? "x402-upto-permit2-proxy" : "x402-exact-permit2-proxy",
  );
  const facilitator = offer.accept.extra?.facilitatorAddress;
  if (!contracts) throw new Error(`no x402 Permit2 proxy on ${chain}`);
  if (upto && (!facilitator || !isAddress(facilitator))) {
    throw new Error("the x402 upto entry names no facilitator");
  }
  const typed: TypedMessage = {
    domain: { name: "Permit2", chainId: chainIdOf(chain), verifyingContract: contracts.permit2 },
    types: { ...PERMIT_WITNESS, Witness: upto ? WITNESS.upto : WITNESS.exact },
    primaryType: "PermitWitnessTransferFrom",
    message: {
      permitted: { token: getAddress(offer.accept.asset), amount: requirements.amount },
      spender: contracts.proxy,
      nonce: BigInt(nonce).toString(),
      deadline: String(now + validity(offer.accept.maxTimeoutSeconds)),
      witness: {
        to: requirements.payTo,
        ...(upto ? { facilitator: getAddress(facilitator as string) } : {}),
        // A little in the past, for the facilitator's clock.
        validAfter: String(Math.max(0, now - 60)),
      },
    },
  };
  return { typed, request: { kind: "typed-data", typedData: { signer: from, ...typed } } };
}

// ---------------------------------------------------------------------------
// x402 `offer-receipt` (specs/extensions/extension-offer-and-receipt.md, v0.6): offers
// and receipts a seller signs with EIP-712. The domain is fixed (chainId 1, no
// contract) whatever network the payment is on; the types are the spec's, never sent.

const OFFER_TYPES = {
  Offer: [
    { name: "version", type: "uint256" },
    { name: "resourceUrl", type: "string" },
    { name: "scheme", type: "string" },
    { name: "network", type: "string" },
    { name: "asset", type: "string" },
    { name: "payTo", type: "string" },
    { name: "amount", type: "string" },
    { name: "validUntil", type: "uint256" },
  ],
};

const RECEIPT_TYPES = {
  Receipt: [
    { name: "version", type: "uint256" },
    { name: "network", type: "string" },
    { name: "resourceUrl", type: "string" },
    { name: "payer", type: "string" },
    { name: "issuedAt", type: "uint256" },
    { name: "transaction", type: "string" },
  ],
};

export interface SignedOfferPayload {
  version: number;
  resourceUrl: string;
  scheme: string;
  network: string;
  asset: string;
  payTo: string;
  amount: string;
  /** Unix seconds; 0: no expiry. */
  validUntil: number;
}

export interface SignedReceiptPayload {
  version: number;
  network: string;
  resourceUrl: string;
  payer: string;
  /** Unix seconds. */
  issuedAt: number;
  /** "": none. */
  transaction: string;
}

/** The typed data a seller signs for an offer or a receipt. */
export function offerReceiptTypedData(kind: "offer", payload: SignedOfferPayload): TypedMessage;
export function offerReceiptTypedData(kind: "receipt", payload: SignedReceiptPayload): TypedMessage;
export function offerReceiptTypedData(
  kind: "offer" | "receipt",
  payload: SignedOfferPayload | SignedReceiptPayload,
): TypedMessage {
  return {
    domain: { name: kind === "offer" ? "x402 offer" : "x402 receipt", version: "1", chainId: 1 },
    types: kind === "offer" ? OFFER_TYPES : RECEIPT_TYPES,
    primaryType: kind === "offer" ? "Offer" : "Receipt",
    message: payload as unknown as Record<string, unknown>,
  };
}

/**
 * The address that signed an offer or a receipt, or null when the signature does not
 * recover (malformed, wrong length). Who that address is allowed to speak for is the
 * caller's question (key binding).
 */
export async function offerReceiptSigner(
  kind: "offer" | "receipt",
  payload: SignedOfferPayload | SignedReceiptPayload,
  signature: string,
): Promise<Address | null> {
  if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) return null;
  try {
    const typed = offerReceiptTypedData(kind as "offer", payload as SignedOfferPayload);
    return await recoverTypedDataAddress({
      ...(typed as Parameters<typeof recoverTypedDataAddress>[0]),
      signature: signature as Hex,
    });
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// PaymentGuard: the on-chain spend limit (contracts/evm).

/** The part of PaymentGuard an agent calls. */
const APPROVE_ABI = parseAbi(["function approve(address spender, uint256 amount) returns (bool)"]);

/** At or above this an allowance is unlimited for Baret (the engine's threshold): never asked here. */
const UNLIMITED = 2n ** 96n;

/**
 * The one-time ERC-20 approval x402 `upto` needs (TB.24e-1): `token` lets the chain's
 * Permit2 move at most `amount`. Bounded on purpose: an unlimited approval is refused.
 * Returns the call and the allowance Baret should report for it.
 */
export function permit2Approval(
  chain: Caip2,
  token: string,
  amount: bigint,
): { call: EvmCall; spender: string; asset: Caip19 } {
  const contracts = uptoContracts(chain);
  if (!contracts) throw new Error(`no Permit2 in the chain file of ${chain}`);
  if (!isAddress(token)) throw new Error("the token is not a 0x address");
  if (amount < 0n || amount >= UNLIMITED) throw new Error("the approval must be a bounded amount");
  return {
    call: {
      to: getAddress(token),
      data: encodeFunctionData({
        abi: APPROVE_ABI,
        functionName: "approve",
        args: [contracts.permit2, amount],
      }),
    },
    spender: `${chain}:${contracts.permit2}`,
    asset: `${chain}/erc20:${getAddress(token)}`,
  };
}

export const PAYMENT_GUARD_ABI = parseAbi([
  "function pay(address merchant, uint256 amount, bytes32 ref)",
  "function available(address merchant) view returns (uint256)",
  "function agent() view returns (address)",
  "function token() view returns (address)",
]);

/**
 * The PaymentGuard.pay call for a payment. `reference` is the invoice id or memo; its
 * keccak256 is the payment's on-chain reference.
 */
export function paymentGuardPay(p: {
  vault: Address;
  merchant: Address;
  amount: bigint;
  reference: string;
}): EvmCall {
  return {
    to: p.vault,
    data: encodeFunctionData({
      abi: PAYMENT_GUARD_ABI,
      functionName: "pay",
      args: [p.merchant, p.amount, keccak256(stringToHex(p.reference))],
    }),
  };
}

// ---------------------------------------------------------------------------
// The wallet as @baret/agent-kit drives it (its `ChainWallet`).

export interface EvmWalletOptions {
  chain: Caip2;
  signer: EvmSigner;
  /** For nonce, gas and broadcast. Not needed when `client` is given. */
  rpcUrl?: string;
  client?: EvmChainClient;
}

export function evmWallet(options: EvmWalletOptions) {
  const { chain, signer } = options;
  chainIdOf(chain);
  let client = options.client ?? null;
  const rpc = (): EvmChainClient => {
    if (client) return client;
    if (!options.rpcUrl) throw new Error("the EVM wallet needs `rpcUrl` (or a `client`)");
    client = rpcClient(options.rpcUrl, chain);
    return client;
  };
  const from = signer.address;
  return {
    chain,
    address: from as string,
    account: `${chain}:${from}`,
    callRequest: (call: EvmCall) => ({
      kind: "call" as const,
      tx: {
        from,
        to: call.to,
        value: (call.value ?? 0n).toString(),
        data: call.data ?? "0x",
      },
    }),
    async sign(call: EvmCall): Promise<string> {
      return signer.signTransaction(await rpc().prepare(from, call));
    },
    send: (raw: string): Promise<string> => rpc().send(raw as Hex),
    x402: {
      offer: (accepts: readonly unknown[], allow?: { upto?: boolean }) =>
        x402Offer(chain, accepts, allow),
      async authorize(offer: X402Offer, now: number) {
        const auth = x402Authorization(chain, from, offer, now);
        return {
          request: auth.request,
          ...(auth.salt ? { payment: { salt: auth.salt } } : {}),
          sign: async () => ({
            ...x402Payload(auth.typed, await signer.signTypedData(auth.typed), from),
            ...(auth.salt ? { salt: auth.salt } : {}),
          }),
        };
      },
      settled: (offer: X402Offer, transaction: string, charged?: string) =>
        evmSettlement(rpc(), from, offer.requirements, transaction, charged),
    },
  };
}
