import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Store } from "./store.js";
import { pgliteSql } from "./testing/pglite.js";

/** The dashboard's reads (TF.25): one account's own keys, and nothing of another's. */
let store: Store;
let mine: { account: string; key: string };
let other: { account: string; key: string };
const NOW = new Date("2026-12-29T12:00:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const USDC = "eip155:8453/erc20:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

const person = async (subject: string) => {
  const a = await store.signIn("github", subject, subject);
  const { row } = await store.createAccountKey(a.id, `${subject}'s agent`);
  return { account: a.id, key: row.id };
};
let n = 0;
const pay = (keyId: string, amount: string, at: Date, asset = USDC) =>
  store.recordPayment({
    keyId,
    chain: "eip155:8453",
    asset,
    payTo: "0x21a31Ee1afC51d94C2eFcCAa2092aD1028285549",
    amount,
    origin: "https://shop.example",
    paymentHash: `h${n++}`,
    requestId: "r",
    decision: "safe",
    at,
  });
const ask = (keyId: string, token: string, at = NOW) =>
  store.createApproval({
    keyId,
    terms: {
      chain: "eip155:8453",
      asset: USDC,
      payTo: "0x21a3",
      amount: "9",
      origin: "https://shop.example",
      scheme: "exact",
    },
    termsHash: "t",
    tokenHash: token,
    expiresAt: new Date(at.getTime() + 900_000),
    now: at,
  });

beforeEach(async () => {
  store = new Store(await pgliteSql());
  await store.migrate();
  mine = await person("mine");
  other = await person("other");
});
afterEach(() => store.close());

describe("activity", () => {
  it("counts checks, outcomes and the newest check per key", async () => {
    await store.countCheck(mine.key, "eip155:8453", ago(10), "safe");
    await store.countCheck(mine.key, "eip155:8453", ago(5), "blocked");
    await store.countCheck(mine.key, "near:testnet", ago(3 * 1440), "caution");
    await store.countCheck(other.key, "near:testnet", ago(1), "blocked");
    expect(await store.accountActivity(mine.account, NOW)).toEqual([
      {
        keyId: mine.key,
        lastCheckAt: ago(5),
        lastCheckDay: "2026-12-29",
        checksToday: 2,
        checksMonth: 3,
        checks30d: 3,
        cautions30d: 1,
        blocked30d: 1,
      },
    ]);
  });

  it("says an outcome was not counted instead of saying there was none", async () => {
    await store.countCheck(mine.key, "near:testnet", ago(5));
    const [a] = await store.accountActivity(mine.account, NOW);
    expect(a).toMatchObject({ checks30d: 1, cautions30d: null, blocked30d: null });
    await store.countCheck(mine.key, "near:testnet", ago(4), "blocked");
    const [b] = await store.accountActivity(mine.account, NOW);
    expect(b).toMatchObject({ checks30d: 2, cautions30d: 0, blocked30d: 1 });
  });
});

describe("spending", () => {
  it("sums the windows the caps use, whatever the case of the asset", async () => {
    await pay(mine.key, "1", ago(59));
    await pay(mine.key, "10", ago(60)); // exactly an hour: out of the hour, as in the caps
    await pay(mine.key, "100", ago(1439), USDC.toLowerCase());
    await pay(mine.key, "1000", ago(1440));
    await pay(mine.key, "10000", ago(31 * 1440));
    await pay(other.key, "7", ago(1));
    const spent = await store.accountSpending(mine.account, NOW);
    expect(spent).toHaveLength(1);
    expect(spent[0]).toMatchObject({
      keyId: mine.key,
      hour: "1",
      day: "111",
      days30: "1111",
      payments30d: 4,
    });
  });

  it("groups by UTC day, today included", async () => {
    await pay(mine.key, "1", new Date("2026-12-29T00:00:00Z"));
    await pay(mine.key, "2", new Date("2026-12-28T23:59:59Z"));
    await pay(mine.key, "4", new Date("2026-12-27T23:59:59Z"));
    await pay(other.key, "8", NOW);
    const days = await store.accountSpendingByDay(mine.account, 2, NOW);
    expect(days.map((d) => [d.day, d.amount, d.payments])).toEqual([
      ["2026-12-29", "1", 1],
      ["2026-12-28", "2", 1],
    ]);
    await expect(store.accountSpendingByDay(mine.account, 0, NOW)).rejects.toThrow(RangeError);
  });
});

describe("payments", () => {
  it("pages through the account's payments, newest first, and never another's", async () => {
    for (const amount of ["1", "2", "3"]) await pay(mine.key, amount, NOW);
    await pay(other.key, "4", NOW);
    const first = await store.accountPayments(mine.account, { limit: 2 });
    expect(first.payments.map((p) => p.amount)).toEqual(["3", "2"]);
    const rest = await store.accountPayments(mine.account, {
      limit: 2,
      before: first.next ?? undefined,
    });
    expect(rest).toMatchObject({ payments: [{ amount: "1" }], next: null });
    expect(await store.accountPayments(mine.account, { keyId: other.key, limit: 5 })).toEqual({
      payments: [],
      next: null,
    });
    expect(await store.latestPaymentId(mine.account)).toBe(first.payments[0]?.id);
  });
});

describe("approvals", () => {
  it("lists the account's requests, waiting ones first", async () => {
    const waiting = await ask(mine.key, "a", ago(5));
    const old = await ask(mine.key, "b", ago(60));
    await ask(other.key, "c");
    const list = await store.accountApprovals(mine.account, 10, NOW);
    expect(list.map((a) => [a.id, a.status])).toEqual([
      [waiting.id, "pending"],
      [old.id, "expired"],
    ]);
  });

  it("takes one decision, from the owner of the key only", async () => {
    const a = await ask(mine.key, "a");
    expect(await store.decideAccountApproval(other.account, a.id, "approved", NOW)).toBeNull();
    expect(await store.decideAccountApproval(mine.account, a.id, "approved", NOW)).toMatchObject({
      status: "approved",
    });
    expect(await store.approvalUsable(mine.key, a.id, "t", NOW)).toBe(true);
    expect(await store.decideAccountApproval(mine.account, a.id, "rejected", NOW)).toBe("closed");
  });

  it("does not decide an expired request, or one of a revoked key", async () => {
    const late = await ask(mine.key, "a", ago(16));
    expect(await store.decideAccountApproval(mine.account, late.id, "approved", NOW)).toBe(
      "closed",
    );
    const a = await ask(mine.key, "b");
    await store.revokeAccountKey(mine.account, mine.key);
    expect(await store.decideAccountApproval(mine.account, a.id, "approved", NOW)).toBeNull();
  });
});
