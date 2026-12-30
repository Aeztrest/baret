import { account } from "@baret/content";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Billing } from "./api.js";

/** Buying and changing a plan (TP.10), with a stand-in for Paddle's script and a fake API. */
const copy = account.billing;
const opened = vi.fn();
let heard: (name: string) => void = () => {};
vi.mock("./paddle.js", () => ({
  openCheckout: async (_b: unknown, id: string | null, listen: (name: string) => void) => {
    heard = listen;
    opened(id);
  },
}));
const { moneyText, PlanCard } = await import("./PlanCard.js");

const billing = (subscription: Billing["subscription"] = null): Billing => ({
  environment: "sandbox",
  clientToken: "test_x",
  plans: ["starter", "builder", "growth"],
  subscription,
});
const active = {
  plan: "builder",
  status: "active",
  renewsAt: "2027-02-01T00:00:00Z",
  endsAt: null,
};
const planRow = (name: string, monthlyChecks = 10_000) => ({
  name,
  monthlyChecks,
  usedThisMonth: 0,
});

let answers: Record<string, { status?: number; body: unknown }>;
let calls: string[];
const reload = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  calls = [];
  answers = {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const step = url.replace("/api/v1/account/billing/", "");
      calls.push(`${step} ${init?.body ?? ""}`.trim());
      const a = answers[step] ?? { status: 500, body: {} };
      return new Response(JSON.stringify(a.body), { status: a.status ?? 200 });
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const card = (props: Partial<Parameters<typeof PlanCard>[0]> = {}, path = "/account") => (
  <MemoryRouter initialEntries={[path]}>
    <PlanCard plan={planRow("free")} billing={billing()} acceptedTerms reload={reload} {...props} />
  </MemoryRouter>
);
const button = (name: string) => screen.getByRole("button", { name });

describe("the plan card", () => {
  it("sells nothing where the API has no billing, and nothing before the terms", () => {
    const { rerender } = render(card({ billing: null }));
    expect(screen.getByTestId("plan").textContent).toContain("Free: 10,000 checks a month");
    expect(screen.queryByRole("button")).toBeNull();
    rerender(card({ acceptedTerms: false }));
    expect(screen.getByText(copy.terms)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("opens the checkout of the API's transaction and waits for the API to say the plan", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    answers.checkout = { status: 201, body: { transactionId: "txn_1" } };
    const { rerender } = render(card());
    fireEvent.click(button("Get Builder"));
    await waitFor(() => expect(opened).toHaveBeenCalledWith("txn_1"));
    expect(calls).toEqual(['checkout {"plan":"builder"}']);
    // Closing the window is not paying.
    act(() => heard("checkout.closed"));
    expect(screen.queryByText(copy.waiting)).toBeNull();

    act(() => heard("checkout.completed"));
    expect(screen.getByText(copy.waiting)).toBeTruthy();
    expect(screen.getByTestId("plan").textContent).toContain("Free");
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(reload).toHaveBeenCalled();
    rerender(card({ plan: planRow("builder", 60_000), billing: billing(active) }));
    expect(screen.queryByText(copy.waiting)).toBeNull();
    expect(screen.getByTestId("plan").textContent).toContain("It renews on 2027-02-01.");
  });

  it("shows the amount before it changes a plan", async () => {
    answers.preview = { body: { change: { action: "charge", amount: "14950", currency: "USD" } } };
    answers.change = { status: 402, body: {} };
    render(card({ plan: planRow("builder", 60_000), billing: billing(active) }));
    fireEvent.click(button("Change to Growth"));
    expect(await screen.findByText(/You pay \$149\.50 now, tax included/)).toBeTruthy();
    expect(calls).toEqual(['preview {"plan":"growth"}']);
    fireEvent.click(button(copy.confirm));
    expect((await screen.findByRole("alert")).textContent).toBe(copy.failures.declined);
  });

  it("offers to keep a cancelled plan, and no change until then", async () => {
    answers.keep = { status: 202, body: { status: "accepted" } };
    const ending = billing({ ...active, endsAt: "2027-02-01T00:00:00Z" });
    render(card({ plan: planRow("builder", 60_000), billing: ending }));
    expect(screen.queryByRole("button", { name: /Change to/ })).toBeNull();
    fireEvent.click(button(copy.keep));
    expect(await screen.findByText(copy.waiting)).toBeTruthy();
  });

  it("asks for the card after an unpaid renewal", () => {
    const due = billing({ ...active, status: "past_due" });
    render(card({ plan: planRow("builder", 60_000), billing: due }));
    expect(screen.getByRole("alert").textContent).toBe(copy.pastDue);
    expect(button(copy.portal)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Change to/ })).toBeNull();
  });

  it("opens a payment link from an e-mail", async () => {
    render(card({}, "/account?_ptxn=txn_9"));
    await waitFor(() => expect(opened).toHaveBeenCalledWith(null));
  });

  it("writes money in the currency's own units", () => {
    expect(moneyText({ action: "charge", amount: "1999", currency: "USD" })).toBe("$19.99");
    expect(moneyText({ action: "charge", amount: "1999", currency: "JPY" })).toBe("¥1,999");
  });
});
