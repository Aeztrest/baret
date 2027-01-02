import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CheckLogEntry } from "./check-log.js";
import { Store } from "./store.js";
import { pgliteSql } from "./testing/pglite.js";

/** The live view's read (ADR-0040): one account's own checks, and nothing of another's. */
let store: Store;
let mine: { account: string; key: string };
let other: { account: string; key: string };

const person = async (subject: string) => {
  const a = await store.signIn("github", subject, subject);
  const { row } = await store.createAccountKey(a.id, `${subject}'s agent`);
  return { account: a.id, key: row.id };
};
const log = (keyId: string | null, requestId: string, over: Partial<CheckLogEntry> = {}) =>
  store.logCheck({
    caller: keyId ? "managed" : "anonymous",
    keyId,
    status: 200,
    chain: "eip155:8453",
    decision: "safe",
    durationMs: 12,
    engineVersion: "t",
    requestId,
    clientIp: "203.0.113.9",
    userAgent: "agent",
    origin: null,
    request: { request: { kind: "call" } },
    response: { decision: "safe", findings: [], estimatedChanges: [] },
    ...over,
  });

beforeEach(async () => {
  store = new Store(await pgliteSql());
  await store.migrate();
  mine = await person("mine");
  other = await person("other");
});
afterEach(() => store.close());

describe("accountChecks", () => {
  it("shows the account's own checks, refused ones too, without the client IP", async () => {
    await log(mine.key, "a");
    await log(other.key, "b");
    await log(null, "c");
    await log(mine.key, "d", {
      status: 503,
      decision: null,
      response: { error: { code: "chain_unavailable", message: "x" } },
    });
    const { checks, more } = await store.accountChecks(mine.account, { limit: 50 });
    expect(more).toBe(false);
    expect(checks).toMatchObject([
      { status: 503, error: "chain_unavailable", decision: null, label: "mine's agent" },
      { status: 200, error: null, decision: "safe", kind: "call", keyId: mine.key },
    ]);
    expect(JSON.stringify(checks)).not.toContain("203.0.113.9");
    const theirs = await store.accountChecks(mine.account, { keyId: other.key, limit: 50 });
    expect(theirs.checks).toEqual([]);
  });

  it("pages both ways and says when newer ones were cut", async () => {
    for (let i = 0; i < 5; i++) await log(mine.key, `r${i}`);
    const all = (await store.accountChecks(mine.account, { limit: 50 })).checks.map((c) => c.id);
    expect([...all].sort((a, b) => Number(b) - Number(a))).toEqual(all);
    const ids = async (page: Parameters<Store["accountChecks"]>[1]) => {
      const r = await store.accountChecks(mine.account, page);
      return [r.checks.map((c) => c.id), r.more];
    };
    expect(await ids({ after: all[0], limit: 2 })).toEqual([[], false]);
    expect(await ids({ after: all[2], limit: 2 })).toEqual([all.slice(0, 2), false]);
    expect(await ids({ after: all[4], limit: 2 })).toEqual([all.slice(0, 2), true]);
    expect(await ids({ before: all[1], limit: 2 })).toEqual([all.slice(2, 4), true]);
    expect(await ids({ before: all[2], limit: 2 })).toEqual([all.slice(3), false]);
  });

  it("cuts long text and survives a body that is not an object", async () => {
    await log(mine.key, "x", { status: 400, decision: null, request: "nonsense", response: null });
    await log(mine.key, "y", { request: { origin: `https://${"a".repeat(5000)}` } });
    const { checks } = await store.accountChecks(mine.account, { limit: 50 });
    expect(checks[0]?.origin).toHaveLength(300);
    expect(checks[1]).toMatchObject({ kind: null, origin: null, findings: null });
  });
});
