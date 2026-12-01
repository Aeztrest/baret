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

const DRAINER = "drain-it-all.testnet";
const call = (over: Partial<CheckLogEntry> = {}): CheckLogEntry => ({
  caller: "anonymous",
  keyId: null,
  status: 200,
  chain: "near:testnet",
  decision: "safe",
  durationMs: 10,
  engineVersion: "0.2.0",
  requestId: "r",
  clientIp: "203.0.113.1",
  userAgent: "sdk/1",
  origin: null,
  request: {},
  response: { decision: "safe", findings: [] },
  ...over,
});
const blocked = (recipient: string, code = "KNOWN_MALICIOUS_ADDRESS") =>
  call({
    decision: "blocked",
    response: {
      decision: "blocked",
      findings: [
        { code, severity: "critical", blocking: true, values: { recipient, amount: "1" } },
        { code: "COUNTERPARTY_FIRST_PAYMENT", severity: "warning", blocking: false, values: {} },
      ],
    },
  });

describe("data report", () => {
  it("counts calls, clients, chains, codes and the addresses findings named", async () => {
    const { row } = await store.createApiKey("pilot");
    await store.logCheck(call());
    await store.logCheck(call({ caller: "managed", keyId: row.id, clientIp: "203.0.113.2" }));
    await store.logCheck(blocked(DRAINER));
    await store.logCheck(blocked(DRAINER, "COUNTERPARTY_REPORTED"));
    await store.logCheck(blocked("other.testnet"));
    await store.logCheck(
      call({ chain: "eip155:10143", decision: "caution", response: { decision: "caution" } }),
    );
    await store.logCheck(
      call({ status: 400, decision: null, response: { error: { code: "invalid_request" } } }),
    );

    const r = await store.dataReport(30);
    expect(r.overview).toMatchObject({ calls: 7, clients: 2, keys: 1 });
    expect(r.byStatus).toEqual([
      { name: "200", calls: 6 },
      { name: "400", calls: 1 },
    ]);
    expect(r.byCaller).toEqual([
      { name: "anonymous", calls: 6 },
      { name: "managed", calls: 1 },
    ]);
    expect(r.byChain).toEqual([
      { chain: "eip155:10143", decision: "caution", calls: 1 },
      { chain: "near:testnet", decision: "blocked", calls: 3 },
      { chain: "near:testnet", decision: "safe", calls: 2 },
    ]);
    expect(r.codes).toEqual([
      { code: "COUNTERPARTY_FIRST_PAYMENT", blocking: 0, calls: 3 },
      { code: "KNOWN_MALICIOUS_ADDRESS", blocking: 2, calls: 2 },
      { code: "COUNTERPARTY_REPORTED", blocking: 1, calls: 1 },
    ]);
    // Only address-bearing values; "amount: 1" is not an address.
    expect(r.flagged.map((f) => [f.chain, f.value, f.calls, f.codes])).toEqual([
      ["near:testnet", DRAINER, 2, ["COUNTERPARTY_REPORTED", "KNOWN_MALICIOUS_ADDRESS"]],
      ["near:testnet", "other.testnet", 1, ["KNOWN_MALICIOUS_ADDRESS"]],
    ]);
    expect(r.userAgents).toEqual([{ name: "sdk/1", calls: 7 }]);
    expect(r.perDay).toHaveLength(1);
    expect(JSON.stringify(r)).not.toContain("203.0.113");
  });

  it("reads only the window and survives odd answers", async () => {
    await store.logCheck(call({ response: { findings: "not a list" } }));
    await store.logCheck(call({ response: null }));
    await store.sql.query(
      "UPDATE check_log SET at = now() - interval '10 days' WHERE response IS NULL",
    );
    const week = await store.dataReport(7);
    expect(week.overview.calls).toBe(1);
    expect(week.codes).toEqual([]);
    expect((await store.dataReport(30)).overview.calls).toBe(2);
  });

  it("answers zeros on an empty log and refuses a bad window", async () => {
    const r = await store.dataReport(30);
    expect(r.overview).toMatchObject({ calls: 0, clients: 0, keys: 0, first: null });
    expect(r.flagged).toEqual([]);
    await expect(store.dataReport(0)).rejects.toThrow(RangeError);
  });
});
