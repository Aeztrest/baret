import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { JsonStellarRpc } from "./rpc.js";

/** A node that limits its first `limited` calls, and how often it was asked. */
const open: Server[] = [];
async function node(limited: number): Promise<{ url: string; calls: () => number }> {
  let n = 0;
  const server = createServer((_req, res) => {
    n++;
    if (n <= limited) {
      res.writeHead(429).end();
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { passphrase: "net" } }));
  });
  open.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, calls: () => n };
}
afterEach(() => {
  for (const s of open.splice(0)) s.close();
});

describe("JsonStellarRpc", () => {
  it("asks the next node at once when one is limited", async () => {
    const [a, b] = [await node(9), await node(0)];
    expect(await new JsonStellarRpc([a.url, b.url], 5000, 5).passphrase()).toBe("net");
    expect([a.calls(), b.calls()]).toEqual([1, 1]);
  });

  it("tries a single node once more, then is unavailable, never a guess", async () => {
    const once = await node(1);
    expect(await new JsonStellarRpc(once.url, 5000, 5).passphrase()).toBe("net");
    const down = await node(9);
    await expect(new JsonStellarRpc(down.url, 5000, 5).passphrase()).rejects.toThrow(
      "stellar rpc getNetwork failed",
    );
    expect(down.calls()).toBe(2);
  });
});
