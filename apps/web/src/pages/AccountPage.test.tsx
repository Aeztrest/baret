import { account as copy } from "@baret/content";
import { fireEvent, render, screen } from "@testing-library/react";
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
    render(<AccountPage />);
    const mark = await screen.findByText(copy.signedOut.lastUsed);
    const github = screen.getByRole("link", { name: copy.signedOut.actions.github });
    expect(mark.parentElement).toBe(github.parentElement);
    const google = screen.getByRole("link", { name: copy.signedOut.actions.google });
    expect(google.parentElement?.textContent).not.toContain(copy.signedOut.lastUsed);
  });

  it("is learned from the callback's ?signedin=, which then leaves the address", async () => {
    window.history.replaceState({}, "", "/account?signedin=google");
    signedOut(["github", "google"]);
    render(<AccountPage />);
    await screen.findByRole("link", { name: copy.signedOut.actions.github });
    expect(lastProvider()).toBe("google");
    expect(window.location.search).toBe("");
  });
});

describe("a click on a provider", () => {
  it("shows that it is opening, and holds the other button", async () => {
    signedOut(["github", "google"]);
    render(<AccountPage />);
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
    render(<AccountPage />);
    const loading = screen.getByText(copy.loading);
    expect(loading.querySelector("svg")).not.toBeNull();
  });
});
