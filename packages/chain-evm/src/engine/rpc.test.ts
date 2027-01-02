import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { RpcUnavailableError, ViemEvmRpc } from "./rpc.js";

let server: Server | null = null;

/** A node that refuses the first `refusals` requests with `status`, then answers. */
async function node(refusals: number, status = 429): Promise<{ url: string; hits: () => number }> {
  let hits = 0;
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      hits += 1;
      if (hits <= refusals) {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "slow down" }));
        return;
      }
      const parsed = JSON.parse(body);
      const answer = (r: { id: number }) => ({ jsonrpc: "2.0", id: r.id, result: "0x279f" });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(Array.isArray(parsed) ? parsed.map(answer) : answer(parsed)));
    });
  });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, hits: () => hits };
}

const rpcFor = (rpcUrl: string) =>
  new ViemEvmRpc({ chainId: 10143, rpcUrl, traceRpcUrl: rpcUrl, timeoutMs: 5000, batch: true });

afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
});

describe("a node that is busy", () => {
  it("is asked again instead of failing the check", async () => {
    const busy = await node(2);
    const rpc = rpcFor(busy.url);
    expect(await rpc.getChainId()).toBe(10143);
    expect(busy.hits()).toBe(3);
  });

  it("is asked again after a server error too", async () => {
    const flaky = await node(1, 503);
    expect(await rpcFor(flaky.url).getChainId()).toBe(10143);
  });

  it("still fails, with no answer, when it never recovers", async () => {
    const down = await node(1000);
    const rpc = rpcFor(down.url);
    await expect(rpc.getChainId()).rejects.toBeInstanceOf(RpcUnavailableError);
    // The first try and four more: it does not ask for ever.
    expect(down.hits()).toBe(5);
  }, 15_000);
});

describe("a sender without the funds", () => {
  // The nodes' own words, read on 2027-01-02: reth (Base, OP Mainnet), Nitro (Arbitrum One).
  it.each([
    [-32003, "EVM error: OutOfFunds"],
    [-32000, "err: insufficient funds for gas * price + value: address 0x1 have 1 want 2"],
  ])("is a failed call, not a node that is down (%i %s)", async (code, message) => {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const parsed = JSON.parse(body);
        const answer = (r: { id: number }) => ({
          jsonrpc: "2.0",
          id: r.id,
          error: { code, message },
        });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(Array.isArray(parsed) ? parsed.map(answer) : answer(parsed)));
      });
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const outcome = await rpcFor(`http://127.0.0.1:${port}`).call(
      {
        from: "0x0000000000000000000000000000000000000001",
        to: "0x0000000000000000000000000000000000000002",
        data: "0x",
        value: 5n,
        gas: null,
      },
      1n,
    );
    expect(outcome).toMatchObject({ ok: false });
  });
});

describe("tokenTransfers", () => {
  /** A node that refuses log queries over `limit` blocks, as Monad's public RPC does over 100. */
  async function logNode(
    limit: number,
    message = "block range too large",
  ): Promise<{ url: string; ranges: number[] }> {
    const ranges: number[] = [];
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const r = JSON.parse(body);
        const answer = (q: { id: number; params: { fromBlock: string; toBlock: string }[] }) => {
          const p = q.params[0] as { fromBlock: string; toBlock: string };
          const range = Number(BigInt(p.toBlock) - BigInt(p.fromBlock)) + 1;
          ranges.push(range);
          return range > limit
            ? {
                jsonrpc: "2.0",
                id: q.id,
                error: { code: -32602, message },
              }
            : { jsonrpc: "2.0", id: q.id, result: [] };
        };
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(Array.isArray(r) ? r.map(answer) : answer(r)));
      });
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    return { url: `http://127.0.0.1:${port}`, ranges };
  }

  const TOKEN = "0x00000000000000000000000000000000000000d4";
  const USER = "0x00000000000000000000000000000000000000a1";

  it("asks again with a smaller range when the node refuses one, and remembers it", async () => {
    const n = await logNode(100);
    const rpc = new ViemEvmRpc({
      chainId: 143,
      rpcUrl: n.url,
      traceRpcUrl: n.url,
      timeoutMs: 5000,
      batch: false,
    });
    const first = await rpc.tokenTransfers([TOKEN], USER, "from", 50_000n, 10_000n);
    // The range that worked, then four older pages of it.
    expect(first.blocks).toBe(500n);
    expect(n.ranges).toEqual([10_000, 1_000, 100, 100, 100, 100, 100]);
    const second = await rpc.tokenTransfers([TOKEN], USER, "to", 50_000n, 10_000n);
    expect(second.blocks).toBe(500n);
    expect(n.ranges.slice(7)).toEqual([100, 100, 100, 100, 100]);
  });

  it("reads a long window in pages, with no gap, and no further than it is asked", async () => {
    const n = await logNode(10_000);
    const rpc = new ViemEvmRpc({
      chainId: 143,
      rpcUrl: n.url,
      traceRpcUrl: n.url,
      timeoutMs: 5000,
      batch: false,
    });
    const day = await rpc.tokenTransfers([TOKEN], USER, "from", 1_000_000n, 25_000n);
    expect(day.blocks).toBe(25_000n);
    expect(n.ranges).toEqual([10_000, 10_000, 5_000]);
    // A young chain: down to its first block.
    expect((await rpc.tokenTransfers([TOKEN], USER, "from", 12_000n, 432_000n)).blocks).toBe(
      12_001n,
    );
    // A window longer than five pages stops there.
    expect((await rpc.tokenTransfers([TOKEN], USER, "from", 1_000_000n, 432_000n)).blocks).toBe(
      50_000n,
    );
  });

  it("does not take a rate limit for a range limit", async () => {
    const n = await logNode(0, "request limit reached");
    const rpc = new ViemEvmRpc({
      chainId: 143,
      rpcUrl: n.url,
      traceRpcUrl: n.url,
      timeoutMs: 5000,
      batch: false,
    });
    await expect(
      rpc.tokenTransfers([TOKEN], USER, "from", 50_000n, 10_000n),
    ).rejects.toBeInstanceOf(RpcUnavailableError);
    expect(n.ranges).toEqual([10_000]);
  });

  it("is unavailable when the node refuses even the smallest range", async () => {
    const n = await logNode(10);
    const rpc = new ViemEvmRpc({
      chainId: 143,
      rpcUrl: n.url,
      traceRpcUrl: n.url,
      timeoutMs: 5000,
      batch: false,
    });
    await expect(
      rpc.tokenTransfers([TOKEN], USER, "from", 50_000n, 10_000n),
    ).rejects.toBeInstanceOf(RpcUnavailableError);
  });
});

describe("simulating at the time the transaction will run (TB.1a)", () => {
  const HEAD = 1_000;
  type Call = { id: number; method: string; params: unknown[] };

  /** A node at block 100; `honours`: which methods run at the time they are given. */
  async function timeNode(honours: { call: "yes" | "ignores" | "refuses"; trace: boolean | null }) {
    const seen: { method: string; time: string | null }[] = [];
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const r = JSON.parse(body) as Call;
        const send = (x: object) => {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: r.id, ...x }));
        };
        const at = (t: string | null | undefined) =>
          `0x${BigInt(t ?? HEAD)
            .toString(16)
            .padStart(64, "0")}`;
        if (r.method === "eth_getBlockByNumber") {
          return send({
            result: { number: "0x64", timestamp: `0x${HEAD.toString(16)}`, transactions: [] },
          });
        }
        if (r.method === "eth_call") {
          const time = (r.params[3] as { time?: string } | undefined)?.time ?? null;
          if (time && honours.call === "refuses") {
            return send({ error: { code: -32602, message: "too many arguments, want at most 3" } });
          }
          seen.push({ method: "call", time });
          return send({ result: at(honours.call === "yes" ? time : null) });
        }
        const time =
          (r.params[2] as { blockOverrides?: { time?: string } }).blockOverrides?.time ?? null;
        if (honours.trace === null) {
          return send({
            error: { code: -32601, message: "the method debug_traceCall does not exist" },
          });
        }
        seen.push({ method: "trace", time });
        return send({
          result: { type: "CREATE", from: "0x", output: at(honours.trace ? time : null) },
        });
      });
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}`;
    const rpc = new ViemEvmRpc({
      chainId: 1,
      rpcUrl: url,
      traceRpcUrl: url,
      timeoutMs: 5000,
      batch: false,
    });
    const params = {
      from: "0x00000000000000000000000000000000000000a1",
      to: "0x00000000000000000000000000000000000000d4",
      data: "0x",
      value: 0n,
      gas: null,
    } as const;
    const run = async () => {
      const block = await rpc.getBlockNumber();
      seen.length = 0;
      await rpc.call(params, block);
      await rpc.traceCall(params, block);
      return seen.slice(-2);
    };
    return { run, seen };
  }
  const nowish = (t: string | null | undefined) =>
    t != null && Math.abs(Number(BigInt(t)) - Date.now() / 1000) < 10;

  it("runs the call and the trace at the present time when the node proves it can", async () => {
    const n = await timeNode({ call: "yes", trace: true });
    expect((await n.run()).map((s) => [s.method, nowish(s.time)])).toEqual([
      ["call", true],
      ["trace", true],
    ]);
    // Proven once: the next check asks nothing extra.
    await n.run();
    expect(n.seen).toHaveLength(2);
  });

  it("uses it for calls when the node has no traces", async () => {
    const n = await timeNode({ call: "yes", trace: null });
    expect(nowish((await n.run()).at(-1)?.time)).toBe(true);
  });

  it.each([
    { call: "refuses", trace: true } as const,
    { call: "ignores", trace: true } as const,
    { call: "yes", trace: false } as const,
  ])("leaves the node's own time when it does not run both at it: %o", async (honours) => {
    const n = await timeNode(honours);
    expect((await n.run()).map((s) => s.time)).toEqual([null, null]);
  });
});
