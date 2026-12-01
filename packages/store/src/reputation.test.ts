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

const SPENDER = "0xAbCdEf0000000000000000000000000000000001";
const verdict = (over: Partial<CheckLogEntry>, findings: unknown[]): CheckLogEntry => ({
  caller: "anonymous",
  keyId: null,
  status: 200,
  chain: "eip155:10143",
  decision: "blocked",
  durationMs: 5,
  engineVersion: "0.2.0",
  requestId: "r",
  clientIp: "203.0.113.1",
  userAgent: null,
  origin: null,
  request: {},
  response: { decision: "blocked", findings },
  ...over,
});
const drainer = (blocking = true) => ({
  code: "UNLIMITED_APPROVAL",
  severity: "critical",
  blocking,
  values: { spender: SPENDER, asset: "USDC" },
});

describe("reputation", () => {
  it("counts the findings that named an address, by code and caller, whatever its case", async () => {
    const { row } = await store.createApiKey("pilot");
    await store.logCheck(verdict({}, [drainer()]));
    await store.logCheck(verdict({ clientIp: "203.0.113.2" }, [drainer(false)]));
    await store.logCheck(
      verdict({ caller: "managed", keyId: row.id }, [
        {
          code: "KNOWN_MALICIOUS_ADDRESS",
          severity: "critical",
          blocking: true,
          values: { address: SPENDER.toLowerCase() },
        },
      ]),
    );
    const r = await store.reputationOf("eip155:10143", SPENDER.toLowerCase());
    expect(r.seen).toMatchObject({ named: 3, blocking: 2, callers: 3 });
    expect(r.seen.codes).toEqual([
      { code: "UNLIMITED_APPROVAL", named: 2, blocking: 1 },
      { code: "KNOWN_MALICIOUS_ADDRESS", named: 1, blocking: 1 },
    ]);
    expect(r.seen.firstSeen).not.toBeNull();
  });

  it("keeps chains apart and ignores values that are not addresses", async () => {
    await store.logCheck(verdict({ chain: "eip155:1" }, [drainer()]));
    await store.logCheck(
      verdict({}, [
        { code: "X", severity: "warning", blocking: false, values: { amount: SPENDER } },
      ]),
    );
    expect((await store.reputationOf("eip155:10143", SPENDER)).seen.named).toBe(0);
    expect((await store.reputationOf("eip155:1", SPENDER)).seen.named).toBe(1);
  });

  it("says not seen, with nulls, for an address it never saw", async () => {
    await store.logCheck(
      verdict({ status: 400, response: { error: { code: "invalid_request" } } }, []),
    );
    expect(await store.reputationOf("near:testnet", "nobody.testnet")).toEqual({
      chain: "near:testnet",
      address: "nobody.testnet",
      seen: { named: 0, blocking: 0, callers: 0, firstSeen: null, lastSeen: null, codes: [] },
    });
  });
});
