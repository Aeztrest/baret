import { getChain } from "@baret/chains";
import { approve, account as copy } from "@baret/content";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Component as AccountPage } from "../pages/AccountPage.js";
import { LIVE_MS } from "./useLive.js";

/** The signed-in dashboard (TF.25) against a fake API. */
const CHAIN = "eip155:10143";
const USDC = getChain(CHAIN)?.usdc?.id as string;
const KEY = "0b6b9a4e-0000-4000-8000-000000000001";
const NOW = "2026-12-29T12:00:00.000Z";
const row = {
  id: KEY,
  prefix: "bk_aaaaaaa",
  label: "Research agent",
  plan: "free",
  createdAt: "2026-12-01T00:00:00.000Z",
  revokedAt: null,
};
const overview = (over: object = {}, day = "1500000") => ({
  now: NOW,
  agents: [
    {
      keyId: KEY,
      lastCheckAt: "2026-12-29T11:57:00.000Z",
      lastCheckDay: "2026-12-29",
      checksToday: 4,
      checksMonth: 40,
      checks30d: 40,
      cautions30d: 1,
      blocked30d: 2,
      budgets: [
        {
          chain: CHAIN,
          asset: USDC,
          hour: "500000",
          day,
          days30: "9000000",
          payments30d: 7,
          perTx: "1000000",
          perHour: null,
          perDay: "20000000",
          approveAbove: "1000000",
          alertAtPercent: null,
        },
      ],
      rules: [{ chain: CHAIN, readable: true }],
    },
  ],
  approvals: [],
  latestPayment: "7",
  ...over,
});
const approval = {
  id: "00000000-0000-4000-8000-000000000009",
  keyId: KEY,
  status: "pending",
  createdAt: NOW,
  expiresAt: "2026-12-29T12:15:00.000Z",
  terms: {
    chain: CHAIN,
    asset: USDC,
    payTo: "0x2222222222222222222222222222222222222222",
    amount: "2500000",
    origin: "https://shop.example",
    scheme: "exact",
  },
};

let answers: Record<string, () => { status?: number; body: unknown }>;
let calls: { method: string; path: string; body?: unknown }[];
const asked = (path: string) => calls.filter((c) => c.path === path).length;

beforeEach(() => {
  window.localStorage.clear();
  calls = [];
  answers = {
    account: () => ({
      body: {
        account: { name: "octo", createdAt: NOW, approvalEmail: "me@example.com" },
        keys: [row],
        maxKeys: 5,
      },
    }),
    "account/overview": () => ({ body: overview() }),
    "account/spending": () => ({ body: { spending: [] } }),
    "account/payments": () => ({
      body: {
        payments: [
          {
            id: "7",
            keyId: KEY,
            chain: CHAIN,
            asset: USDC,
            payTo: "0x2222222222222222222222222222222222222222",
            amount: "500000",
            origin: "https://data.example",
            decision: "safe",
            at: NOW,
          },
        ],
        next: null,
      },
    }),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace("/api/v1/", "").split("?")[0] as string;
      calls.push({
        method: init?.method ?? "GET",
        path,
        ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
      });
      const a = answers[path]?.() ?? { status: 404, body: {} };
      return new Response(JSON.stringify(a.body), { status: a.status ?? 200 });
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The first tile: what was allowed in 24 hours. */
const shown = (amount: string) =>
  waitFor(() => {
    const tile = screen.getByRole("link", { name: copy.tiles.spent }).closest("li");
    expect(tile?.querySelector(".tile-value")?.textContent).toContain(amount);
    return tile;
  });

const open = (path = "/account") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <AccountPage />
    </MemoryRouter>,
  );

describe("the dashboard", () => {
  it("shows what was allowed today, the agent beside its limit, and the newest payment", async () => {
    open();
    expect(await shown("1.5")).toBeTruthy();
    const link = screen.getAllByRole("link", { name: "Research agent" });
    const row = link.map((l) => l.closest("tr")).find((tr) => tr);
    const inRow = within(row as HTMLElement);
    expect(inRow.getByText(/^1\.5 of 20 /)).toBeTruthy();
    expect(inRow.getByText("3 minutes ago")).toBeTruthy();
    expect(inRow.getByRole("cell", { name: "40" })).toBeTruthy();
    expect((await screen.findAllByText("data.example")).length).toBeGreaterThan(0);
    // Nothing waits, so nothing asks for attention.
    expect(screen.queryByText(copy.attention.title)).toBeNull();
  });

  it("opens an agent from the address, with its rules", async () => {
    answers[`account/keys/${KEY}/policies`] = () => ({ body: { policies: [] } });
    open(`/account?view=agents&agent=${KEY}`);
    expect(await screen.findByRole("heading", { name: "Research agent", level: 1 })).toBeTruthy();
    expect(await screen.findByText(copy.rules.none)).toBeTruthy();
    const tabs = within(screen.getByRole("navigation", { name: "Research agent" }));
    fireEvent.click(tabs.getByRole("link", { name: copy.agents.tabs.checks }));
    expect(await screen.findByText(copy.usage.failed)).toBeTruthy();
    const side = within(screen.getByRole("navigation", { name: copy.title }));
    fireEvent.click(side.getByRole("link", { name: copy.views.payments }));
    expect(screen.getByRole("heading", { name: copy.views.payments, level: 1 })).toBeTruthy();
  });

  it("asks again on its own, stops when paused, and says when it could not", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    open();
    await shown("1.5");
    answers["account/overview"] = () => ({ body: overview({}, "3250000") });
    await act(() => vi.advanceTimersByTimeAsync(LIVE_MS));
    expect(await shown("3.25")).toBeTruthy();

    answers["account/overview"] = () => ({ status: 503, body: {} });
    await act(() => vi.advanceTimersByTimeAsync(LIVE_MS));
    // The last numbers stay, and are said to be old.
    expect(await shown("3.25")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/^Not updated since/);

    fireEvent.click(screen.getByRole("button", { name: copy.live.pause }));
    const before = asked("account/overview");
    await act(() => vi.advanceTimersByTimeAsync(LIVE_MS * 3));
    expect(asked("account/overview")).toBe(before);
  });

  it("goes back to the door when the session has ended", async () => {
    let signedIn = true;
    const account = answers.account as () => { body: unknown };
    answers.account = () => (signedIn ? account() : { status: 401, body: {} });
    answers["auth/providers"] = () => ({ body: { providers: ["github"] } });
    answers["account/overview"] = () => {
      signedIn = false;
      return { status: 401, body: {} };
    };
    open();
    expect(await screen.findByRole("link", { name: copy.signedOut.actions.github })).toBeTruthy();
  });

  it("approves a waiting payment only after a second yes", async () => {
    answers["account/overview"] = () => ({ body: overview({ approvals: [approval] }) });
    answers[`account/approvals/${approval.id}`] = () => ({
      body: { ...approval, status: "approved" },
    });
    open();
    fireEvent.click(await screen.findByRole("link", { name: copy.attention.approvalAction }));
    fireEvent.click(screen.getByRole("button", { name: new RegExp(approve.approve) }));
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    answers["account/overview"] = () => ({
      body: overview({ approvals: [{ ...approval, status: "approved" }] }),
    });
    fireEvent.click(await screen.findByText(approve.confirm));
    expect(await screen.findByText(copy.approvals.none)).toBeTruthy();
    expect(calls.find((c) => c.method === "POST")).toEqual({
      method: "POST",
      path: `account/approvals/${approval.id}`,
      body: { decision: "approve" },
    });
  });

  it("walks a new account through its first agent, and sees it connect", async () => {
    const secret = `bk_${"a".repeat(43)}`;
    let keys: unknown[] = [];
    answers.account = () => ({
      body: {
        account: { name: "octo", createdAt: NOW, approvalEmail: null },
        keys,
        maxKeys: 5,
      },
    });
    const idle = { ...overview().agents[0], checks30d: 0, lastCheckAt: null, budgets: [] };
    answers["account/overview"] = () => ({
      body: overview({ agents: keys.length ? [idle] : [], latestPayment: null }),
    });
    answers["account/keys"] = () => {
      keys = [row];
      return { status: 201, body: { key: secret, ...row } };
    };
    vi.useFakeTimers({ shouldAdvanceTime: true });
    open();
    await screen.findByText(copy.create.form);
    fireEvent.change(screen.getByLabelText(copy.create.label), {
      target: { value: "Research agent" },
    });
    fireEvent.click(screen.getByRole("button", { name: copy.create.action }));
    expect((await screen.findByTestId("new-key")).textContent).toBe(secret);
    expect(screen.getByText(copy.created.waiting)).toBeTruthy();
    answers["account/overview"] = () => ({ body: overview() });
    await act(() => vi.advanceTimersByTimeAsync(LIVE_MS));
    expect(await screen.findByText(copy.created.connected)).toBeTruthy();
  });

  it("signs out from the profile, and closes the menu on Escape", async () => {
    answers["auth/signout"] = () => ({ body: {} });
    open();
    const profile = await screen.findByRole("button", { name: /octo/ });
    fireEvent.click(profile);
    expect(screen.getByRole("button", { name: copy.signOut })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("button", { name: copy.signOut })).toBeNull();
    expect(document.activeElement).toBe(profile);
    fireEvent.click(profile);
    fireEvent.click(screen.getByRole("button", { name: copy.signOut }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
  });
});

describe("the acceptance step", () => {
  const account =
    (terms?: object, keys: object[] = []) =>
    () => ({
      body: {
        account: { name: "octo", createdAt: NOW, approvalEmail: null },
        keys,
        maxKeys: 5,
        ...(terms ? { terms } : {}),
      },
    });
  const open = () =>
    render(
      <MemoryRouter initialEntries={["/account?view=connect"]}>
        <AccountPage />
      </MemoryRouter>,
    );
  const next = () => screen.getByRole("button", { name: copy.accept.action }) as HTMLButtonElement;

  it("asks for both, unticked, before the first key", async () => {
    let acceptedAt: string | null = null;
    answers.account = () => account({ version: "v1", acceptedAt })();
    answers["account/terms"] = () => {
      acceptedAt = NOW;
      return { body: { version: "v1", acceptedAt } };
    };
    open();
    await screen.findByText(copy.accept.title);
    expect(screen.queryByText(copy.create.form)).toBeNull();
    const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual([false, false]);
    fireEvent.click(boxes[0] as HTMLElement);
    expect(next().disabled).toBe(true);
    fireEvent.click(boxes[1] as HTMLElement);
    fireEvent.click(next());
    await screen.findByText(copy.create.form);
    expect(calls.find((c) => c.path === "account/terms")?.body).toEqual({ version: "v1" });
  });

  it("shows the texts again, unticked, when they changed meanwhile", async () => {
    let version = "v1";
    answers.account = () => account({ version, acceptedAt: null }, [row])();
    answers["account/terms"] = () => {
      version = "v2";
      return { status: 409, body: { error: { code: "terms_changed" } } };
    };
    open();
    await screen.findByText(copy.accept.changed);
    for (const b of screen.getAllByRole("checkbox")) fireEvent.click(b);
    fireEvent.click(next());
    await waitFor(() => expect(asked("account")).toBe(2));
    const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual([false, false]);
  });

  it("asks nothing when accepted, or when the API does not know of terms", async () => {
    for (const terms of [{ version: "v1", acceptedAt: NOW }, undefined]) {
      answers.account = account(terms);
      const { unmount } = open();
      await screen.findByText(copy.create.form);
      expect(screen.queryByText(copy.accept.title)).toBeNull();
      unmount();
    }
  });
});

describe("the plan on the checks page (TP.7b)", () => {
  const view = async (plan?: object) => {
    const signedIn = answers.account?.() as { body: object };
    answers.account = () => ({ body: { ...signedIn.body, ...(plan ? { plan } : {}) } });
    answers[`account/keys/${KEY}/usage`] = () => ({
      body: { usedThisMonth: 40, resetsAt: "2027-01-01T00:00:00.000Z", usage: [] },
    });
    render(
      <MemoryRouter initialEntries={["/account?view=checks"]}>
        <AccountPage />
      </MemoryRouter>,
    );
    await screen.findByText(copy.usage.month);
  };

  it("sets the account's checks against its one limit", async () => {
    await view({ name: "builder", monthlyChecks: 60_000, usedThisMonth: 1_234 });
    expect(screen.getByText("1,234 of 60,000 checks")).toBeTruthy();
  });

  it("shows no limit when there is none, or when the API sends no plan", async () => {
    await view({ name: "unlimited", monthlyChecks: null, usedThisMonth: 9 });
    expect(screen.queryByText(copy.usage.plan)).toBeNull();
    cleanup();
    await view();
    expect(screen.queryByText(copy.usage.plan)).toBeNull();
  });
});
