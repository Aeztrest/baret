import { getChain } from "@baret/chains";
import { approve, account as copy } from "@baret/content";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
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

const open = (path = "/account") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <AccountPage />
    </MemoryRouter>,
  );

describe("the dashboard", () => {
  it("shows what was allowed today, the agent beside its limit, and the newest payment", async () => {
    open();
    expect(await screen.findByText("1.5")).toBeTruthy();
    expect(screen.getByText(copy.top.spent)).toBeTruthy();
    const card = screen.getAllByRole("button", { name: "Open Research agent" })[0]?.closest("li");
    const inCard = within(card as HTMLElement);
    expect(inCard.getByText(/^1\.5 of 20 /)).toBeTruthy();
    expect(inCard.getByText("Last check 3 minutes ago")).toBeTruthy();
    expect(inCard.getByText("40 checks in 30 days, 2 blocked")).toBeTruthy();
    expect((await screen.findAllByText("data.example")).length).toBeGreaterThan(0);
    expect(screen.getByText(copy.attention.none)).toBeTruthy();
  });

  it("opens an agent from the address, with its rules", async () => {
    answers[`account/keys/${KEY}/policies`] = () => ({ body: { policies: [] } });
    open(`/account?view=agents&agent=${KEY}`);
    expect(await screen.findByRole("heading", { name: "Research agent", level: 2 })).toBeTruthy();
    expect(await screen.findByText(copy.rules.none)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: copy.agents.back }));
    expect(screen.queryByRole("heading", { name: "Research agent", level: 2 })).toBeNull();
  });

  it("asks again on its own, stops when paused, and says when it could not", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    open();
    await screen.findByText("1.5");
    answers["account/overview"] = () => ({ body: overview({}, "3250000") });
    await act(() => vi.advanceTimersByTimeAsync(LIVE_MS));
    expect(await screen.findByText("3.25")).toBeTruthy();

    answers["account/overview"] = () => ({ status: 503, body: {} });
    await act(() => vi.advanceTimersByTimeAsync(LIVE_MS));
    // The last numbers stay, and are said to be old.
    expect(screen.getByText("3.25")).toBeTruthy();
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
    fireEvent.click(await screen.findByRole("button", { name: copy.attention.approvalAction }));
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
    await screen.findByText(copy.start.title);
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
});
