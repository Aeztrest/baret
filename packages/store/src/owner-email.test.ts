import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EmailConfirmLimitError, MAX_EMAIL_CONFIRMATIONS_PER_HOUR, Store } from "./index.js";
import { pgliteSql } from "./testing/pglite.js";

/** The owner's approval address (TB.24g-2). */
let store: Store;
beforeEach(async () => {
  store = new Store(await pgliteSql());
  await store.migrate();
});
afterEach(() => store.close());

const NOW = new Date("2027-01-15T08:00:00Z");
const later = (s: number) => new Date(NOW.getTime() + s * 1000);

describe("approval address", () => {
  it("is set only by its confirmation link, once, before it expires", async () => {
    const a = await store.signIn("github", "1", "octo");
    const { key, row } = await store.createAccountKey(a.id, "agent");
    expect(key).toMatch(/^bk_/);
    expect(await store.keyOwnerEmail(row.id)).toBeNull();

    await store.requestEmailConfirmation({
      accountId: a.id,
      email: "o@example.com",
      tokenHash: "h1",
      now: NOW,
    });
    expect(await store.approvalEmail(a.id)).toBeNull();
    expect(await store.confirmEmail("nope", later(1))).toBeNull();
    expect(await store.confirmEmail("h1", later(1))).toEqual({ email: "o@example.com" });
    expect(await store.confirmEmail("h1", later(2))).toBeNull();
    expect(await store.approvalEmail(a.id)).toBe("o@example.com");
    expect(await store.keyOwnerEmail(row.id)).toBe("o@example.com");

    await store.requestEmailConfirmation({
      accountId: a.id,
      email: "x@example.com",
      tokenHash: "h2",
      now: NOW,
    });
    expect(await store.confirmEmail("h2", later(86_401))).toBeNull();
    expect(await store.approvalEmail(a.id)).toBe("o@example.com");

    await store.clearApprovalEmail(a.id);
    expect(await store.keyOwnerEmail(row.id)).toBeNull();
  });

  it("sends at most the hourly limit of links, and a key with no account has no address", async () => {
    const a = await store.signIn("github", "2", "dev");
    for (let i = 0; i < MAX_EMAIL_CONFIRMATIONS_PER_HOUR; i++) {
      await store.requestEmailConfirmation({
        accountId: a.id,
        email: "d@example.com",
        tokenHash: `h${i}`,
        now: NOW,
      });
    }
    await expect(
      store.requestEmailConfirmation({
        accountId: a.id,
        email: "d@example.com",
        tokenHash: "over",
        now: later(60),
      }),
    ).rejects.toBeInstanceOf(EmailConfirmLimitError);
    await store.requestEmailConfirmation({
      accountId: a.id,
      email: "d@example.com",
      tokenHash: "next",
      now: later(3_601),
    });

    const operator = await store.createApiKey("operator key");
    expect(await store.keyOwnerEmail(operator.row.id)).toBeNull();
  });
});
