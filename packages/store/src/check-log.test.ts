import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CheckLogEntry } from "./check-log.js";
import { Store } from "./store.js";
import { pgliteSql } from "./testing/pglite.js";

let store: Store;
beforeEach(async () => {
  store = new Store(await pgliteSql());
  await store.migrate();
});
afterEach(() => store.close());

const entry = (over: Partial<CheckLogEntry> = {}): CheckLogEntry => ({
  caller: "anonymous",
  keyId: null,
  status: 200,
  chain: "near:testnet",
  decision: "blocked",
  durationMs: 41.6,
  engineVersion: "0.2.0",
  requestId: "req-1",
  clientIp: "203.0.113.9",
  userAgent: "test",
  origin: "https://example.com",
  request: { chain: "near:testnet", request: { receiverId: "drain-it-all.testnet" } },
  response: { decision: "blocked", findings: [{ code: "KNOWN_MALICIOUS_ADDRESS" }] },
  ...over,
});

const rows = async () =>
  (await store.sql.query("SELECT * FROM check_log ORDER BY id")).rows as Record<string, unknown>[];

describe("check log", () => {
  it("keeps the call as received and as answered, IP included", async () => {
    const { row } = await store.createApiKey("pilot");
    await store.logCheck(entry({ caller: "managed", keyId: row.id }));
    const [r] = await rows();
    expect(r).toMatchObject({
      caller: "managed",
      key_id: row.id,
      status: 200,
      chain: "near:testnet",
      decision: "blocked",
      duration_ms: 42,
      client_ip: "203.0.113.9",
      origin: "https://example.com",
      request: { request: { receiverId: "drain-it-all.testnet" } },
      response: { findings: [{ code: "KNOWN_MALICIOUS_ADDRESS" }] },
    });
    expect(r?.at).toBeInstanceOf(Date);
  });

  it("keeps a refused call and one whose body was not JSON", async () => {
    await store.logCheck(entry({ status: 400, decision: null, chain: null, request: null }));
    expect((await rows())[0]).toMatchObject({ status: 400, request: null, chain: null });
  });

  it("logs a body with NUL characters instead of losing it", async () => {
    await store.logCheck(entry({ request: { memo: "a\u0000b" } }));
    expect((await rows())[0]?.request).toEqual({ memo: "a�b" });
  });

  it("refuses an unknown caller kind", async () => {
    await expect(store.logCheck(entry({ caller: "someone" as never }))).rejects.toThrow();
  });
});
