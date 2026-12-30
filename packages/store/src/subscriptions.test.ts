import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Store } from "./store.js";
import type { SubscriptionEvent } from "./subscriptions.js";
import { pgliteSql } from "./testing/pglite.js";

let store: Store;
let accountId: string;
beforeEach(async () => {
  store = new Store(await pgliteSql());
  await store.migrate();
  accountId = (await store.signIn("github", "1", "octo", null)).id;
});
afterEach(() => store.close());

const at = (minute: number) => new Date(Date.UTC(2027, 0, 1, 0, minute));
const event = (over: Partial<SubscriptionEvent> = {}): SubscriptionEvent => ({
  id: "sub_1",
  accountId,
  customerId: "ctm_1",
  plan: "builder",
  status: "active",
  renewsAt: at(1000),
  endsAt: null,
  occurredAt: at(0),
  ...over,
});
const plan = async () => (await store.accountPlan(accountId)).name;

describe("subscriptions", () => {
  it("puts the account on the plan it pays for, and back on Free at the end", async () => {
    expect(await store.accountSubscription(accountId)).toBeNull();
    expect(await store.applySubscription(event())).toBe("applied");
    expect(await plan()).toBe("builder");
    await store.applySubscription(event({ plan: "growth", occurredAt: at(1) }));
    expect(await plan()).toBe("growth");
    // A cancellation that is only ordered, and a renewal being retried, keep the plan.
    await store.applySubscription(event({ endsAt: at(1000), occurredAt: at(2) }));
    expect(await plan()).toBe("builder");
    await store.applySubscription(event({ status: "past_due", occurredAt: at(3) }));
    expect(await plan()).toBe("builder");
    await store.applySubscription(event({ status: "canceled", occurredAt: at(4) }));
    expect(await plan()).toBe("free");
    expect(await store.accountSubscription(accountId)).toMatchObject({ status: "canceled" });
  });

  it("takes an event twice, and leaves an older one out", async () => {
    await store.applySubscription(event({ status: "canceled", occurredAt: at(5) }));
    expect(await store.applySubscription(event({ occurredAt: at(1) }))).toBe("stale");
    expect(await plan()).toBe("free");
    const last = event({ occurredAt: at(6) });
    expect(await store.applySubscription(last)).toBe("applied");
    expect(await store.applySubscription(last)).toBe("applied");
    expect(await plan()).toBe("builder");
  });

  it("keeps the largest paid plan when an account has two subscriptions", async () => {
    await store.applySubscription(event({ id: "sub_big", plan: "scale" }));
    await store.applySubscription(event({ id: "sub_small", plan: "starter", occurredAt: at(1) }));
    expect(await plan()).toBe("scale");
    expect(await store.accountSubscription(accountId)).toMatchObject({ id: "sub_big" });
    await store.applySubscription(
      event({ id: "sub_big", plan: "scale", status: "canceled", occurredAt: at(2) }),
    );
    expect(await plan()).toBe("starter");
  });

  it("never moves a subscription to another account, and refuses an unknown one", async () => {
    const other = (await store.signIn("github", "2", "other", null)).id;
    await store.applySubscription(event());
    await store.applySubscription(event({ accountId: other, occurredAt: at(1) }));
    expect(await plan()).toBe("builder");
    expect((await store.accountPlan(other)).name).toBe("free");
    const nobody = "00000000-0000-4000-8000-000000000000";
    expect(await store.applySubscription(event({ id: "sub_2", accountId: nobody }))).toBe(
      "unknown_account",
    );
  });
});
