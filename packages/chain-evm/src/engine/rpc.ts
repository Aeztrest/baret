import { ChainUnavailableError } from "@baret/core";
import {
  type Address,
  BaseError,
  CallExecutionError,
  ContractFunctionRevertedError,
  createPublicClient,
  erc20Abi,
  getAddress,
  type Hex,
  HttpRequestError,
  http,
  isAddress,
  type PublicClient,
  parseAbi,
  parseAbiItem,
  TimeoutError,
} from "viem";

/** Where and how to reach one EVM chain's nodes. */
export interface EvmRpcConfig {
  chainId: number;
  rpcUrl: string;
  /** Node for debug_traceCall when the main RPC lacks it; the same URL when it has it. */
  traceRpcUrl: string;
  timeoutMs: number;
  /**
   * Send reads as JSON-RPC batches. Some nodes reject debug_traceCall inside a batch
   * (Baret-GOAT); the chain registry's `features.rpcBatch` decides.
   */
  batch: boolean;
}

export interface CallParams {
  from: Address;
  to: Address | null;
  data: Hex;
  value: bigint;
  gas: bigint | null;
  /** The price per gas the call runs at; absent: none (the node runs it for free). */
  gasPrice?: bigint;
}

export type CallOutcome =
  | { ok: true; returnData: Hex }
  | { ok: false; revertReason: string | null; revertData: Hex | null };

/** One `callTracer` frame, as returned by `debug_traceCall` with `withLog`. */
export interface RawCallFrame {
  type: string;
  from: string;
  to?: string;
  value?: string;
  gas?: string;
  gasUsed?: string;
  input?: string;
  output?: string;
  error?: string;
  revertReason?: string;
  calls?: RawCallFrame[];
  logs?: { address: string; topics: string[]; data: string }[];
}

/**
 * The RPC did not answer. Distinct from a revert, which is a valid answer. A
 * ChainUnavailableError, so the API answers 503 and never a verdict.
 */
export class RpcUnavailableError extends ChainUnavailableError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "RpcUnavailableError";
  }
}

/**
 * The chain reads the analysis needs. An interface so tests drive the whole
 * pipeline with an in-memory fake instead of a node. Implementations throw
 * RpcUnavailableError when the node does not answer; the API turns that into
 * a 503, never into a verdict.
 */
export interface EvmRpc {
  getChainId(): Promise<number>;
  /**
   * Throws RpcUnavailableError unless every node this adapter uses (reads and
   * traces) is on the expected chain. An answer about another chain's state
   * is worse than no answer.
   */
  verifyChain(): Promise<void>;
  getBlockNumber(): Promise<bigint>;
  getGasPrice(): Promise<bigint>;
  getBalance(address: Address, block: bigint): Promise<bigint>;
  /** Transactions the account has sent (its nonce) by `block`. */
  getTransactionCount(address: Address, block: bigint): Promise<number>;
  getCode(address: Address, block: bigint): Promise<Hex>;
  getStorageAt(address: Address, slot: Hex, block: bigint): Promise<Hex>;
  call(params: CallParams, block: bigint): Promise<CallOutcome>;
  estimateGas(params: CallParams, block: bigint): Promise<bigint | null>;
  /** Null when the node does not offer `debug_traceCall`. */
  traceCall(params: CallParams, block: bigint): Promise<RawCallFrame | null>;
  erc20Balance(token: Address, owner: Address, block: bigint): Promise<bigint | null>;
  /** `name` is read only to spot a message in it; absent when an implementation has none. */
  erc20Meta(
    token: Address,
  ): Promise<{ symbol: string | null; decimals: number | null; name?: string | null }>;
  /** Which of `addresses` are vaults the PaymentGuardFactory deployed. A failed read is "no". */
  factoryVaults(factory: Address, addresses: readonly Address[], block: bigint): Promise<Address[]>;
  /** A vault's `owner()`, at the head. Null when the address has none or the read failed. */
  vaultOwner(vault: Address): Promise<Address | null>;
  /**
   * ERC-20 `Transfer` events of `tokens` in which `account` is the sender (`side: "from"`) or
   * the receiver (`"to"`), in at most `maxBlocks` blocks ending at `toBlock`. Nodes cap the
   * range of one `eth_getLogs` differently (10 000 blocks on many, 100 on Monad's public RPC):
   * a refused range is asked again ten times smaller, down to 100, and the range that worked
   * is kept for the next call. A longer window is read in pages of that range, newest
   * first, at most `MAX_LOG_PAGES`. `blocks` is what was actually read, with no gap before
   * `toBlock`. Throws RpcUnavailableError when the node does not answer for the newest page.
   */
  tokenTransfers(
    tokens: readonly Address[],
    account: Address,
    side: "from" | "to",
    toBlock: bigint,
    maxBlocks: bigint,
  ): Promise<{ transfers: TokenTransfer[]; blocks: bigint }>;
}

export interface TokenTransfer {
  token: Address;
  from: Address;
  to: Address;
  value: bigint;
}

/** The smallest log range asked for; a node that refuses it is down for this purpose. */
const MIN_LOG_RANGE = 100n;

/** The largest: what most keyed nodes serve in one query. */
const MAX_LOG_RANGE = 10_000n;
/** Log queries one side of a history may cost. */
const MAX_LOG_PAGES = 5;

/** How nodes say a log query spans too many blocks or results. */
const RANGE_REFUSED = /range|too large|too many|exceed|limit|results/i;
/**
 * How they say the caller asks too often. It shares words with the above, but a smaller range
 * does not help, and learning one from it would shorten every later history.
 */
const RATE_REFUSED = /request limit|rate.?limit|too many requests|per second|credits|quota/i;

const TRANSFER_EVENT = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 value)",
);

const FACTORY_ABI = parseAbi(["function isVault(address vault) view returns (bool)"]);
const OWNER_ABI = parseAbi(["function owner() view returns (address)"]);

const toHex = (n: bigint) => `0x${n.toString(16)}` as Hex;

function revertReasonOf(err: unknown): string | null {
  if (err instanceof BaseError) {
    const reverted = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (reverted instanceof ContractFunctionRevertedError) return reverted.reason ?? null;
    return err.shortMessage;
  }
  return null;
}

/** A node answering "execution reverted" is a result; anything else is an outage. */
function isRevert(err: unknown): boolean {
  if (!(err instanceof BaseError)) return false;
  const msg = `${err.shortMessage} ${err.details ?? ""}`.toLowerCase();
  return (
    err instanceof CallExecutionError &&
    (msg.includes("revert") ||
      msg.includes("out of gas") ||
      msg.includes("insufficient") ||
      // reth's words for a sender that cannot pay the value (Base and OP Mainnet, 2027-01-02).
      msg.includes("outoffunds"))
  );
}

/** The node refused the request itself (a JSON-RPC error, a 4xx), as opposed to not answering. */
function isRpcAnswer(err: unknown): boolean {
  if (!(err instanceof BaseError)) return false;
  if (err.walk((e) => e instanceof TimeoutError)) return false;
  const http = err.walk((e) => e instanceof HttpRequestError) as HttpRequestError | null;
  if (http) return (http.status ?? 500) >= 400 && (http.status ?? 500) < 500 && http.status !== 429;
  return true;
}

function isMissingMethod(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : "";
  return msg.includes("method") && (msg.includes("not") || msg.includes("unsupported"));
}

/** Creation code that returns `block.timestamp`: TIMESTAMP, MSTORE at 0, RETURN 32 bytes. */
const RETURN_TIMESTAMP = "0x4260005260206000f3";
const MAX_HEADS = 16;

/**
 * A node that answers "too many requests" or a 5xx is asked again, each time
 * after twice the wait: 0.25 s, 0.5 s, 1 s, 2 s (under 4 s in all). A burst of
 * checks, such as a page of demo panels loading together, then waits instead
 * of failing: without this the plan's per-second limit turned an honest
 * request into "Can't reach Baret". A node that is really down still fails,
 * and the request still gets no verdict.
 */
const RETRY = { retryCount: 4, retryDelay: 250 } as const;

export class ViemEvmRpc implements EvmRpc {
  private readonly client: PublicClient;
  private traceSupported: boolean | null = null;
  private readonly expectedChainId: number;
  private chainVerified = false;

  private readonly traceClient: PublicClient | null;

  /**
   * Reads go to `rpcUrl` as JSON-RPC batches (when the chain allows it), so one
   * analysis is a handful of HTTP requests instead of dozens. Traces go to
   * `traceRpcUrl`, which may be another node when the main plan has no
   * debug_traceCall.
   */
  constructor(config: EvmRpcConfig) {
    const timeoutMs = config.timeoutMs;
    this.expectedChainId = config.chainId;
    this.traceClient =
      config.traceRpcUrl === config.rpcUrl
        ? null
        : createPublicClient({
            transport: http(config.traceRpcUrl, { timeout: timeoutMs, ...RETRY }),
          });
    this.client = createPublicClient({
      batch: { multicall: false },
      transport: http(config.rpcUrl, {
        timeout: timeoutMs,
        ...RETRY,
        ...(config.batch ? { batch: { wait: 10 } } : {}),
      }),
    });
  }

  private async guard<T>(what: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (cause) {
      throw new RpcUnavailableError(`${what} failed`, { cause });
    }
  }

  getChainId() {
    return this.guard("eth_chainId", () => this.client.getChainId());
  }

  async verifyChain(): Promise<void> {
    if (this.chainVerified) return;
    const clients = [this.client, ...(this.traceClient ? [this.traceClient] : [])];
    const ids = await this.guard("eth_chainId", () =>
      Promise.all(clients.map((c) => c.getChainId())),
    );
    const wrong = ids.find((id) => id !== this.expectedChainId);
    if (wrong !== undefined) {
      throw new RpcUnavailableError(
        `RPC is on chain ${wrong}, expected chain ${this.expectedChainId}`,
      );
    }
    this.chainVerified = true;
  }

  /** The pinned heads' times, for the time a transaction sent now would run at. */
  private readonly heads = new Map<bigint, bigint>();
  /** Whether this node runs calls and traces at a time it is given; null: not asked yet. */
  private nextBlock: Promise<boolean> | null = null;

  getBlockNumber() {
    return this.guard("eth_getBlockByNumber", async () => {
      const head = await this.client.getBlock({ blockTag: "latest" });
      this.heads.set(head.number, head.timestamp);
      // Analyses overlap; the few newest heads are the ones still in use.
      for (const old of this.heads.keys()) {
        if (this.heads.size <= MAX_HEADS) break;
        this.heads.delete(old);
      }
      return head.number;
    });
  }

  /**
   * The time to simulate at (TB.1a): a node runs `eth_call` at the pinned block's own time,
   * which is past, so a contract that compares `block.timestamp` with a deadline or a start
   * time answers differently from the block the transaction will land in. Null when the node
   * does not take the override. Only the time: `block.number` is not the L2 height on every
   * chain (Arbitrum), so a number given here could be wrong where the node's is right.
   */
  private async timeFor(block: bigint): Promise<bigint | null> {
    const pinned = this.heads.get(block);
    if (pinned === undefined) return null;
    this.nextBlock ??= this.probeTime(block, pinned);
    if (!(await this.nextBlock)) return null;
    const now = BigInt(Math.floor(Date.now() / 1000));
    return now > pinned ? now : pinned + 1n;
  }

  /**
   * Nodes disagree: some refuse the fourth `eth_call` parameter, some accept and ignore it.
   * So the node is asked to run code that returns `block.timestamp` at a made-up time, and
   * the override is used only if that time comes back from the call and, where there are
   * traces, from the trace too. A node that did not answer at all is asked again next time.
   */
  private async probeTime(block: bigint, pinned: bigint): Promise<boolean> {
    const time = toHex(pinned + 77n);
    const code = { data: RETURN_TIMESTAMP };
    const raw = (c: PublicClient) =>
      c.request as unknown as (a: { method: string; params: unknown[] }) => Promise<unknown>;
    const same = (out: unknown) =>
      typeof out === "string" && /^0x[0-9a-f]+$/i.test(out) && BigInt(out) === BigInt(time);
    try {
      const called = await raw(this.client)({
        method: "eth_call",
        params: [code, toHex(block), {}, { time }],
      });
      if (!same(called)) return false;
    } catch (err) {
      if (!isRpcAnswer(err)) this.nextBlock = null;
      return false;
    }
    try {
      const frame = (await raw(this.traceClient ?? this.client)({
        method: "debug_traceCall",
        params: [code, toHex(block), { tracer: "callTracer", blockOverrides: { time } }],
      })) as RawCallFrame | null;
      return same(frame?.output);
    } catch (err) {
      if (isRpcAnswer(err)) return isMissingMethod(err);
      this.nextBlock = null;
      return false;
    }
  }

  getGasPrice() {
    return this.guard("eth_gasPrice", () => this.client.getGasPrice());
  }

  getBalance(address: Address, block: bigint) {
    return this.guard("eth_getBalance", () =>
      this.client.getBalance({ address, blockNumber: block }),
    );
  }

  getTransactionCount(address: Address, block: bigint) {
    return this.guard("eth_getTransactionCount", () =>
      this.client.getTransactionCount({ address, blockNumber: block }),
    );
  }

  getCode(address: Address, block: bigint) {
    return this.guard("eth_getCode", async () => {
      const code = await this.client.getCode({ address, blockNumber: block });
      return code ?? "0x";
    });
  }

  getStorageAt(address: Address, slot: Hex, block: bigint) {
    return this.guard("eth_getStorageAt", async () => {
      const v = await this.client.getStorageAt({ address, slot, blockNumber: block });
      return v ?? "0x";
    });
  }

  async call(params: CallParams, block: bigint): Promise<CallOutcome> {
    const time = await this.timeFor(block);
    try {
      const res = await this.client.call({
        account: params.from,
        to: params.to ?? undefined,
        data: params.data,
        value: params.value,
        ...(params.gas != null ? { gas: params.gas } : {}),
        ...(params.gasPrice != null ? { gasPrice: params.gasPrice } : {}),
        blockNumber: block,
        ...(time !== null ? { blockOverrides: { time } } : {}),
      });
      return { ok: true, returnData: res.data ?? "0x" };
    } catch (err) {
      if (isRevert(err)) {
        const data =
          err instanceof BaseError
            ? ((
                err.walk((e) => typeof (e as { data?: unknown }).data === "string") as {
                  data?: Hex;
                } | null
              )?.data ?? null)
            : null;
        return { ok: false, revertReason: revertReasonOf(err), revertData: data };
      }
      throw new RpcUnavailableError("eth_call failed", { cause: err });
    }
  }

  async estimateGas(params: CallParams, block: bigint): Promise<bigint | null> {
    try {
      return await this.client.estimateGas({
        account: params.from,
        to: params.to ?? undefined,
        data: params.data,
        value: params.value,
        ...(params.gas != null ? { gas: params.gas } : {}),
        ...(params.gasPrice != null ? { gasPrice: params.gasPrice } : {}),
        blockNumber: block,
      });
    } catch {
      // A revert makes estimation fail too; the call result already says so.
      return null;
    }
  }

  async traceCall(params: CallParams, block: bigint): Promise<RawCallFrame | null> {
    if (this.traceSupported === false) return null;
    const callObject: Record<string, string> = {
      from: params.from,
      data: params.data,
      value: toHex(params.value),
    };
    if (params.to) callObject.to = params.to;
    if (params.gas != null) callObject.gas = toHex(params.gas);
    if (params.gasPrice != null) callObject.gasPrice = toHex(params.gasPrice);
    const time = await this.timeFor(block);
    try {
      // debug_ methods are not in viem's typed RPC schema.
      const request = (this.traceClient ?? this.client).request as unknown as (args: {
        method: string;
        params: unknown[];
      }) => Promise<unknown>;
      const frame = (await request({
        method: "debug_traceCall",
        params: [
          callObject,
          toHex(block),
          {
            tracer: "callTracer",
            tracerConfig: { withLog: true },
            ...(time !== null ? { blockOverrides: { time: toHex(time) } } : {}),
          },
        ],
      })) as RawCallFrame;
      this.traceSupported = true;
      return frame;
    } catch (err) {
      if (isMissingMethod(err)) this.traceSupported = false;
      return null;
    }
  }

  async erc20Balance(token: Address, owner: Address, block: bigint): Promise<bigint | null> {
    try {
      return await this.client.readContract({
        address: token,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [owner],
        blockNumber: block,
      });
    } catch {
      return null;
    }
  }

  async factoryVaults(factory: Address, addresses: readonly Address[], block: bigint) {
    const answers = await Promise.all(
      addresses.map((a) =>
        this.client
          .readContract({
            address: factory,
            abi: FACTORY_ABI,
            functionName: "isVault",
            args: [a],
            blockNumber: block,
          })
          .catch(() => false),
      ),
    );
    return addresses.filter((_, i) => answers[i] === true);
  }

  async vaultOwner(vault: Address) {
    try {
      const owner = await this.client.readContract({
        address: vault,
        abi: OWNER_ABI,
        functionName: "owner",
      });
      return isAddress(owner) ? getAddress(owner) : null;
    } catch {
      return null;
    }
  }

  async erc20Meta(token: Address) {
    const [symbol, decimals, name] = await Promise.all([
      this.client
        .readContract({ address: token, abi: erc20Abi, functionName: "symbol" })
        .catch(() => null),
      this.client
        .readContract({ address: token, abi: erc20Abi, functionName: "decimals" })
        .catch(() => null),
      this.client
        .readContract({ address: token, abi: erc20Abi, functionName: "name" })
        .catch(() => null),
    ]);
    return { symbol, decimals, name };
  }

  /** The log range this node accepted last; learnt from refusals. */
  private logRange: bigint | null = null;

  async tokenTransfers(
    tokens: readonly Address[],
    account: Address,
    side: "from" | "to",
    toBlock: bigint,
    maxBlocks: bigint,
  ): Promise<{ transfers: TokenTransfer[]; blocks: bigint }> {
    const page = async (fromBlock: bigint, lastBlock: bigint): Promise<TokenTransfer[]> => {
      const logs = await this.client.getLogs({
        address: [...tokens],
        event: TRANSFER_EVENT,
        args: side === "from" ? { from: account } : { to: account },
        fromBlock,
        toBlock: lastBlock,
        strict: true,
      });
      return logs.map((l) => ({
        token: getAddress(l.address),
        from: getAddress(l.args.from),
        to: getAddress(l.args.to),
        value: l.args.value,
      }));
    };
    const start = toBlock >= maxBlocks ? toBlock - maxBlocks + 1n : 0n;
    const largest = maxBlocks < MAX_LOG_RANGE ? maxBlocks : MAX_LOG_RANGE;
    let range = this.logRange !== null && this.logRange < largest ? this.logRange : largest;
    for (;;) {
      const fromBlock = toBlock - start >= range ? toBlock - range + 1n : start;
      try {
        const newest = await page(fromBlock, toBlock);
        this.logRange = range;
        // The node's range is known now: the older pages, side by side.
        const older: { from: bigint; to: bigint }[] = [];
        for (let end = fromBlock - 1n; end >= start && older.length < MAX_LOG_PAGES - 1; ) {
          const from = end - start >= range ? end - range + 1n : start;
          older.push({ from, to: end });
          end = from - 1n;
        }
        const read = await Promise.all(older.map((p) => page(p.from, p.to).catch(() => null)));
        // A page that failed ends the history there: what is older would leave a gap.
        const missing = read.indexOf(null);
        const kept = missing === -1 ? read.length : missing;
        const oldest = kept === 0 ? fromBlock : (older[kept - 1]?.from ?? fromBlock);
        return {
          blocks: toBlock - oldest + 1n,
          transfers: [newest, ...read.slice(0, kept)].flatMap((p) => p ?? []),
        };
      } catch (cause) {
        const msg = cause instanceof BaseError ? `${cause.shortMessage} ${cause.details}` : "";
        if (range > MIN_LOG_RANGE && RANGE_REFUSED.test(msg) && !RATE_REFUSED.test(msg)) {
          range = range / 10n > MIN_LOG_RANGE ? range / 10n : MIN_LOG_RANGE;
          continue;
        }
        throw new RpcUnavailableError("eth_getLogs failed", { cause });
      }
    }
  }
}
