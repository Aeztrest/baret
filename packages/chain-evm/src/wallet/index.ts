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
export type SettlementCheck =
  | { status: "confirmed"; amount: string }
  | { status: "pending" }
  | { status: "mismatch"; reason: string; amount?: string }
  | { status: "unavailable"; reason: string };

const TRANSFER_TOPIC = keccak256(stringToHex("Transfer(address,address,uint256)"));

export async function evmSettlement(
  client: EvmChainClient,
  payer: Address,
  requirements: PaymentRequirements,
  transaction: string,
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
  if (r.status !== "success") return { status: "mismatch", reason: "the transaction reverted" };
  const topicOf = (a: string) => `0x${a.slice(2).toLowerCase().padStart(64, "0")}`;
  let paid = 0n;
  for (const l of r.logs) {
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
  /** The token's EIP-712 domain name and version. */
  extra?: { name?: string; version?: string };
}

/** A 402 entry this wallet can pay, read into Baret's terms. */
export interface X402Offer {
  accept: X402Accept;
  requirements: PaymentRequirements;
}

/** The entry of `accepts` this chain can pay with the "exact" scheme, or null. */
export function x402Offer(chain: Caip2, accepts: readonly unknown[]): X402Offer | null {
  const names = new Set([chain, X402_V1_NAMES[chain]].filter(Boolean));
  for (const raw of accepts) {
    const a = raw as Partial<X402Accept> | null;
    if (a?.scheme !== "exact" || typeof a.network !== "string" || !names.has(a.network)) {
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
        scheme: "exact",
        network: chain,
        payTo: getAddress(a.payTo),
        asset,
        amount,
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
}

export function x402Authorization(
  chain: Caip2,
  from: Address,
  offer: X402Offer,
  now: number,
  nonce: Hex = toHex(crypto.getRandomValues(new Uint8Array(32))),
): X402Authorization {
  const { accept, requirements } = offer;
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
): { signature: Hex; authorization: TypedMessage["message"] } {
  return { signature, authorization: typed.message };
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
      offer: (accepts: readonly unknown[]) => x402Offer(chain, accepts),
      async authorize(offer: X402Offer, now: number) {
        const auth = x402Authorization(chain, from, offer, now);
        return {
          request: auth.request,
          sign: async () => x402Payload(auth.typed, await signer.signTypedData(auth.typed)),
        };
      },
      settled: (offer: X402Offer, transaction: string) =>
        evmSettlement(rpc(), from, offer.requirements, transaction),
    },
  };
}
