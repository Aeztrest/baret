import { account } from "@baret/content";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Component as ConfirmEmailPage } from "./ConfirmEmailPage.js";

/** /account/confirm-email: sends the fragment's token once and says what it set. */
const copy = account.confirmEmail;
afterEach(() => vi.unstubAllGlobals());

describe("/account/confirm-email", () => {
  it("confirms the address from the link", async () => {
    const token = "b".repeat(43);
    window.history.replaceState({}, "", `/account/confirm-email#${token}`);
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ email: "me@example.com" }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(
      <MemoryRouter>
        <ConfirmEmailPage />
      </MemoryRouter>,
    );
    await screen.findByText(copy.done.replace("{email}", "me@example.com"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(window.location.hash).toBe("");
  });

  it("says a used or expired link is not valid", async () => {
    window.history.replaceState({}, "", `/account/confirm-email#${"c".repeat(43)}`);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 404 })),
    );
    render(
      <MemoryRouter>
        <ConfirmEmailPage />
      </MemoryRouter>,
    );
    await screen.findByText(copy.invalid);
  });
});
