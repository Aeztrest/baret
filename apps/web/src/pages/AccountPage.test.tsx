import { account as copy } from "@baret/content";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lastProvider, rememberProvider, signedInWith } from "../account/api.js";
import { Component as AccountPage } from "./AccountPage.js";

/** /account signed out: a button per provider, "last used", and feedback on a click. */
function signedOut(providers: string[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.endsWith("/auth/providers")
        ? new Response(JSON.stringify({ providers }))
        : new Response(JSON.stringify({ error: { code: "signed_out" } }), { status: 401 }),
    ),
  );
}

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState({}, "", "/account");
});
afterEach(() => vi.unstubAllGlobals());

describe("last used provider", () => {
  it("is kept in the browser, and only a known provider counts", () => {
    expect(lastProvider()).toBeNull();
    rememberProvider("google");
    expect(lastProvider()).toBe("google");
    window.localStorage.setItem("baret.account.lastProvider", "gitlab");
    expect(lastProvider()).toBeNull();
    expect(signedInWith("?signedin=github")).toBe("github");
    expect(signedInWith("?signedin=evil")).toBeNull();
  });

  it("is marked beside its button", async () => {
    rememberProvider("github");
    signedOut(["github", "google"]);
    render(
      <MemoryRouter>
        <AccountPage />
      </MemoryRouter>,
    );
    const mark = await screen.findByText(copy.signedOut.lastUsed);
    const github = screen.getByRole("link", { name: copy.signedOut.actions.github });
    expect(mark.parentElement).toBe(github.parentElement);
    const google = screen.getByRole("link", { name: copy.signedOut.actions.google });
    expect(google.parentElement?.textContent).not.toContain(copy.signedOut.lastUsed);
  });

  it("is learned from the callback's ?signedin=, which then leaves the address", async () => {
    window.history.replaceState({}, "", "/account?signedin=google");
    signedOut(["github", "google"]);
    render(
      <MemoryRouter>
        <AccountPage />
      </MemoryRouter>,
    );
    await screen.findByRole("link", { name: copy.signedOut.actions.github });
    expect(lastProvider()).toBe("google");
    expect(window.location.search).toBe("");
  });
});

describe("a click on a provider", () => {
  it("shows that it is opening, and holds the other button", async () => {
    signedOut(["github", "google"]);
    render(
      <MemoryRouter>
        <AccountPage />
      </MemoryRouter>,
    );
    const google = await screen.findByRole("link", { name: copy.signedOut.actions.google });
    // The navigation itself is the browser's; the test only watches the page react.
    google.addEventListener("click", (e) => e.preventDefault());
    fireEvent.click(google);
    const opening = await screen.findByRole("link", { name: copy.signedOut.opening.google });
    expect(opening.getAttribute("aria-busy")).toBe("true");
    const github = screen.getByRole("link", { name: copy.signedOut.actions.github });
    expect(github.getAttribute("aria-disabled")).toBe("true");
  });
});

describe("while the session is checked", () => {
  it("says so beside a spinner", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {})),
    );
    render(
      <MemoryRouter>
        <AccountPage />
      </MemoryRouter>,
    );
    const loading = screen.getByText(copy.loading);
    expect(loading.querySelector("svg")).not.toBeNull();
  });
});

describe("approval e-mail", () => {
  function signedIn(approvalEmail: string | null, put: { status: number; body?: unknown }) {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? "GET"} ${url}`);
        if (url.endsWith("/account/approval-email")) {
          return new Response(JSON.stringify(put.body ?? {}), { status: put.status });
        }
        return new Response(
          JSON.stringify({
            account: { name: "octo", createdAt: "2026-12-01T00:00:00Z", approvalEmail },
            keys: [],
            maxKeys: 5,
          }),
        );
      }),
    );
    return calls;
  }

  it("asks for a confirmation link, and says it was sent", async () => {
    const calls = signedIn(null, { status: 202 });
    render(
      <MemoryRouter>
        <AccountPage />
      </MemoryRouter>,
    );
    await screen.findByText(copy.approvalEmail.none);
    fireEvent.change(screen.getByLabelText(copy.approvalEmail.label), {
      target: { value: "me@example.com" },
    });
    fireEvent.click(screen.getByText(copy.approvalEmail.action));
    await screen.findByText(copy.approvalEmail.sent.replace("{email}", "me@example.com"));
    expect(calls).toContain("PUT /api/v1/account/approval-email");
  });

  it("shows the confirmed address, and says when e-mail is not set up", async () => {
    signedIn("me@example.com", { status: 503, body: { error: { code: "email_unavailable" } } });
    render(
      <MemoryRouter>
        <AccountPage />
      </MemoryRouter>,
    );
    await screen.findByText(copy.approvalEmail.current.replace("{email}", "me@example.com"));
    fireEvent.click(screen.getByText(copy.approvalEmail.change));
    fireEvent.change(screen.getByLabelText(copy.approvalEmail.label), {
      target: { value: "new@example.com" },
    });
    fireEvent.click(screen.getByText(copy.approvalEmail.action));
    await screen.findByText(copy.approvalEmail.unavailable);
  });
});
