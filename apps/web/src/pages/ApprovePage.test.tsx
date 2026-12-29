import { approve as copy } from "@baret/content";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Component as ApprovePage } from "./ApprovePage.js";

/** /approve: the terms from the link, one decision, and nothing decided by opening it. */
const TOKEN = "a".repeat(43);
const view = (status: string) => ({
  id: "00000000-0000-4000-8000-000000000000",
  status,
  expiresAt: "2026-12-19T12:15:00.000Z",
  terms: {
    chain: "eip155:10143",
    asset: "eip155:10143/erc20:0xf817257fed379853cDe0fa4F97AB987181B1E5Ea",
    payTo: "0x2222222222222222222222222222222222222222",
    amount: "2500000",
    origin: "https://shop.example",
    scheme: "exact",
  },
});

function api(answers: Record<string, { status?: number; body: unknown }>) {
  const calls: { path: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace("/api/v1/approvals/owner/", "");
      calls.push({ path, body: JSON.parse(String(init?.body)) });
      const a = answers[path];
      return new Response(JSON.stringify(a?.body ?? {}), { status: a ? (a.status ?? 200) : 404 });
    }),
  );
  return calls;
}

beforeEach(() => window.history.replaceState({}, "", `/approve#${TOKEN}`));
afterEach(() => vi.unstubAllGlobals());

describe("/approve", () => {
  it("shows the terms, takes the token out of the address, and approves only after a second yes", async () => {
    const calls = api({ view: { body: view("pending") }, decide: { body: view("approved") } });
    render(
      <MemoryRouter>
        <ApprovePage />
      </MemoryRouter>,
    );
    const hold = await screen.findByRole("button", { name: new RegExp(copy.approve) });
    expect(window.location.hash).toBe("");
    expect(screen.getByText("shop.example")).toBeTruthy();
    expect(calls.map((c) => c.path)).toEqual(["view"]);
    // One press decides nothing: it asks.
    fireEvent.click(hold);
    expect(calls).toHaveLength(1);
    fireEvent.click(await screen.findByText(copy.confirm));
    await screen.findByText(copy.outcome.approved);
    expect(calls[1]).toEqual({ path: "decide", body: { token: TOKEN, decision: "approve" } });
  });

  it("hears a press made the moment the button is on the page", async () => {
    api({ view: { body: view("pending") } });
    const pressed = new MutationObserver(() => {
      const hold = screen.queryByRole("button", { name: new RegExp(copy.approve) });
      if (!hold) return;
      pressed.disconnect();
      hold.click();
    });
    pressed.observe(document.body, { childList: true, subtree: true });
    render(
      <MemoryRouter>
        <ApprovePage />
      </MemoryRouter>,
    );
    await screen.findByText(copy.confirm);
  });

  it("says a request already decided or gone, and a link that is not valid", async () => {
    api({ view: { body: view("expired") } });
    const { unmount } = render(
      <MemoryRouter>
        <ApprovePage />
      </MemoryRouter>,
    );
    await screen.findByText(copy.outcome.expired);
    unmount();
    window.history.replaceState({}, "", "/approve");
    api({});
    render(
      <MemoryRouter>
        <ApprovePage />
      </MemoryRouter>,
    );
    await screen.findByText(copy.outcome.invalid);
  });

  it("says when the decision came too late", async () => {
    api({ view: { body: view("pending") }, decide: { status: 409, body: {} } });
    render(
      <MemoryRouter>
        <ApprovePage />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByText(copy.reject));
    await screen.findByText(copy.outcome.closed);
  });
});
