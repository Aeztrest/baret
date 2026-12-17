import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Store } from "./store.js";
import { pgliteSql } from "./testing/pglite.js";
import {
  APPROVAL_USE_SECONDS,
  ApprovalLimitError,
  MAX_PENDING_APPROVALS,
} from "./x402-approvals.js";

let store: Store;
beforeEach(async () => {
  store = new Store(await pgliteSql());
  await store.migrate();
});
afterEach(() => store.close());

const NOW = new Date("2026-12-17T10:00:00Z");
const later = (s: number) => new Date(NOW.getTime() + s * 1000);
const terms = {
  chain: "eip155:8453",
  asset: "eip155:8453/erc20:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  payTo: "0x21a31Ee1afC51d94C2eFcCAa2092aD1028285549",
  amount: "7000000",
  origin: "https://shop.example",
  scheme: "exact",
};
const open = (keyId: string, token = "t1", hash = "h1") =>
  store.createApproval({
    keyId,
    terms,
    termsHash: hash,
    tokenHash: token,
    expiresAt: later(900),
    now: NOW,
  });

describe("x402 approvals (TB.24g)", () => {
  it("waits, is decided once through its token, and is used once for its own terms", async () => {
    const { row: key } = await store.createApiKey("a");
    const a = await open(key.id);
    expect(a).toMatchObject({ status: "pending", terms: { payTo: terms.payTo.toLowerCase() } });
    expect(await store.approvalUsable(key.id, a.id, "h1", later(1))).toBe(false);

    expect((await store.approvalByToken("t1", later(1)))?.id).toBe(a.id);
    expect((await store.decideApproval("t1", "approved", later(10)))?.status).toBe("approved");
    expect(await store.decideApproval("t1", "rejected", later(11))).toBeNull(); // decided already

    expect(await store.approvalUsable(key.id, a.id, "other terms", later(20))).toBe(false);
    expect(await store.approvalUsable(key.id, a.id, "h1", later(20))).toBe(true);
    expect(await store.consumeApproval(key.id, a.id, "h1", later(21))).toBe(true);
    expect(await store.consumeApproval(key.id, a.id, "h1", later(22))).toBe(false);
    expect((await store.findApproval(key.id, a.id, later(23)))?.status).toBe("used");
  });

  it("is only its own key's, and lapses when nobody decides or nobody uses it", async () => {
    const { row: key } = await store.createApiKey("a");
    const { row: other } = await store.createApiKey("b");
    const a = await open(key.id);
    expect(await store.findApproval(other.id, a.id, later(1))).toBeNull();
    expect((await store.findApproval(key.id, a.id, later(901)))?.status).toBe("expired");
    expect(await store.decideApproval("t1", "approved", later(901))).toBeNull();

    const b = await open(key.id, "t2");
    await store.decideApproval("t2", "approved", later(10));
    expect(await store.consumeApproval(other.id, b.id, "h1", later(20))).toBe(false);
    const late = later(10 + APPROVAL_USE_SECONDS + 1);
    expect(await store.consumeApproval(key.id, b.id, "h1", late)).toBe(false);
    expect((await store.findApproval(key.id, b.id, late))?.status).toBe("expired");
  });

  it("refuses a rejected approval and limits the requests waiting per key", async () => {
    const { row: key } = await store.createApiKey("a");
    const a = await open(key.id);
    await store.decideApproval("t1", "rejected", later(5));
    expect(await store.consumeApproval(key.id, a.id, "h1", later(6))).toBe(false);
    for (let i = 0; i < MAX_PENDING_APPROVALS; i++) await open(key.id, `w${i}`);
    await expect(open(key.id, "one more")).rejects.toBeInstanceOf(ApprovalLimitError);
  });
});
