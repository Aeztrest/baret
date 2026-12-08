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

describe("tokenTransfers", () => {
  /** A node that refuses log queries over `limit` blocks, as Monad's public RPC does over 100. */
  async function logNode(limit: number): Promise<{ url: string; ranges: number[] }> {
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
                error: { code: -32602, message: "block range too large" },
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
    expect(first.blocks).toBe(100n);
    expect(n.ranges).toEqual([10_000, 1_000, 100]);
    const second = await rpc.tokenTransfers([TOKEN], USER, "to", 50_000n, 10_000n);
    expect(second.blocks).toBe(100n);
    expect(n.ranges.slice(3)).toEqual([100]);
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
