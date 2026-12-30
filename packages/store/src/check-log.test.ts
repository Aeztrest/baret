import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CHECK_LOG_DAYS, type CheckLogEntry, IP_DAYS } from "./check-log.js";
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

describe("the limits of the check log (ADR-0037)", () => {
  it("erases old IPs, deletes old records with their reviews, and keeps the rest", async () => {
    const now = new Date("2026-12-30T12:00:00Z");
    const age = async (requestId: string, days: number) => {
      await store.logCheck(entry({ requestId }));
      await store.reviewCheck({ requestId, label: "correct" });
      await store.sql.query("UPDATE check_log SET at = $2 WHERE request_id = $1", [
        requestId,
        new Date(now.getTime() - days * 86_400_000).toISOString(),
      ]);
    };
    await age("new", IP_DAYS - 1);
    await age("old", IP_DAYS + 1);
    await age("older", CHECK_LOG_DAYS + 1);

    expect(await store.pruneCheckLog(now)).toEqual({ deleted: 1, ipsErased: 1 });
    expect((await rows()).map((r) => [r.request_id, r.client_ip])).toEqual([
      ["new", "203.0.113.9"],
      ["old", "erased"],
    ]);
    // What the threat data is made of stays.
    expect((await rows())[1]?.response).toMatchObject({ decision: "blocked" });
    const { rows: reviews } = await store.sql.query(
      "SELECT request_id FROM check_review ORDER BY request_id",
    );
    expect(reviews).toEqual([{ request_id: "new" }, { request_id: "old" }]);
    expect(await store.pruneCheckLog(now)).toEqual({ deleted: 0, ipsErased: 0 });
  });
});
