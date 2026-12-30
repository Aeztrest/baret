import { getChain } from "@baret/chains";
import { describe, expect, it } from "vitest";
import type { AccountKey, Agent, Budget, OwnApproval, Payment } from "./api.js";
import { attentionOf } from "./attention.js";
import { ceiling } from "./Bars.js";
import { byDay, nearLimit, pretty, totals, used } from "./money.js";
import { merge } from "./Payments.js";
import { ago } from "./when.js";

/** The dashboard's arithmetic (TF.25): sums, limits, and what needs the owner. */
const usdc = (chain: string) => getChain(chain)?.usdc?.id as string;
const BASE = "eip155:8453";
const TESTNET = "eip155:10143";
const budget = (over: Partial<Budget> = {}): Budget => ({
  chain: BASE,
  asset: usdc(BASE),
  hour: "0",
  day: "0",
  days30: "0",
  payments30d: 1,
  perTx: null,
  perHour: null,
  perDay: null,
  approveAbove: null,
  alertAtPercent: null,
  ...over,
});
const agent = (keyId: string, ...budgets: Budget[]): Agent => ({
  keyId,
  lastCheckAt: null,
  lastCheckDay: null,
  checksToday: 0,
  checksMonth: 0,
  checks30d: 0,
  cautions30d: 0,
  blocked30d: 0,
  budgets,
  rules: [],
});

describe("totals", () => {
  it("adds one coin over agents, and never testnet money to real money", () => {
    const t = totals(
      [
        agent("a", budget({ day: "1500000" })),
        agent(
          "b",
          budget({ day: "250000" }),
          budget({ chain: TESTNET, asset: usdc(TESTNET), day: "9000000" }),
        ),
      ],
      "day",
    );
    expect(t.map((x) => [x.testnet, x.amount])).toEqual([
      [false, "1.75"],
      [true, "9"],
    ]);
  });

  it("leaves an asset it has no decimals for out of the sum", () => {
    const unknown = budget({ asset: `${BASE}/erc20:0x${"1".repeat(40)}`, day: "5" });
    expect(totals([agent("a", unknown)], "day")).toEqual([]);
  });
});

describe("amounts", () => {
  it("groups, trims, and never shows a payment as zero", () => {
    expect(pretty("1234.500000")).toBe("1,234.5");
    expect(pretty("0")).toBe("0");
    expect(pretty("0.0004", 2)).toBe("<0.01");
    expect(pretty("12345678901234567890.5")).toBe("12,345,678,901,234,567,890.5");
  });
});

describe("limits", () => {
  it("reads the share used, rounded down, and names the nearest window", () => {
    expect(used("999", "1000")).toBe(99);
    expect(used("0", "0")).toBe(100);
    expect(used("5", null)).toBeNull();
    expect(nearLimit(budget({ day: "79", perDay: "100" }))).toBeNull();
    expect(nearLimit(budget({ day: "80", perDay: "100", hour: "9", perHour: "10" }))).toEqual({
      window: "hour",
      percent: 90,
    });
    // The owner's own share wins over the default.
    expect(nearLimit(budget({ day: "50", perDay: "100", alertAtPercent: 50 }))).not.toBeNull();
  });
});

describe("by day", () => {
  it("shows a day without a payment as zero, today last", () => {
    const now = Date.parse("2026-12-29T12:00:00Z");
    const row = { keyId: "a", chain: BASE, asset: usdc(BASE), payments: 1 };
    const [s] = byDay([{ ...row, day: "2026-12-29", amount: "2000000" }], now);
    expect(s?.days).toHaveLength(30);
    expect(s?.days.at(-1)).toEqual({ label: "2026-12-29", value: 2 });
    expect(s?.days.at(-2)?.value).toBe(0);
  });
});

describe("what needs the owner", () => {
  const key = (id: string, revokedAt: string | null = null): AccountKey => ({
    id,
    prefix: "bk_",
    label: id,
    plan: "free",
    createdAt: "",
    revokedAt,
  });
  it("puts a waiting payment first, and leaves revoked agents out", () => {
    const approval = { id: "x", status: "pending" } as OwnApproval;
    const items = attentionOf(
      {
        now: "",
        latestPayment: null,
        approvals: [{ ...approval, id: "old", status: "used" }, approval],
        agents: [
          agent("a", budget({ day: "95", perDay: "100", approveAbove: "10" })),
          agent("b", budget()),
          agent("gone", budget()),
          { ...agent("c", budget()), rules: [{ chain: BASE, readable: false }] },
        ],
      },
      [key("a"), key("b"), key("c"), key("gone", "2026-12-01")],
      null,
    );
    expect(items.map((i) => [i.kind, "keyId" in i ? i.keyId : ""])).toEqual([
      ["approval", ""],
      ["unreadable", "c"],
      ["near", "a"],
      ["noEmail", ""],
      ["noLimits", "b"],
    ]);
  });
});

describe("payments list", () => {
  const list = (ids: number[], next: string | null) => ({
    payments: ids.map((id) => ({ id: String(id) }) as Payment),
    next,
  });
  const ids = (l: ReturnType<typeof merge>) => l.payments.map((p) => p.id).join();
  it("keeps older pages when new payments arrive, and never hides a gap", () => {
    const joined = merge(list([5, 4, 3, 2], "2"), list([6, 5], "5"));
    expect([ids(joined), joined.next]).toEqual(["6,5,4,3,2", "2"]);
    const gap = merge(list([5, 4], "4"), list([9, 8], "8"));
    expect([ids(gap), gap.next]).toEqual(["9,8", "8"]);
  });
});

describe("how long ago", () => {
  it("counts by the API's clock", () => {
    const now = "2026-12-29T12:00:00Z";
    expect(ago("2026-12-29T11:59:30Z", now)).toBe("just now");
    expect(ago("2026-12-29T12:00:05Z", now)).toBe("just now");
    expect(ago("2026-12-29T11:57:00Z", now)).toBe("3 minutes ago");
    expect(ago("2026-12-27T12:00:00Z", now)).toBe("2 days ago");
  });
});

describe("ceiling", () => {
  it("is a round number that no bar passes", () => {
    expect([0, 0.03, 3.65, 9.6, 41, 797].map(ceiling)).toEqual([1, 0.04, 4, 10, 50, 1000]);
  });
});
