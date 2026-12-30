import { common, near, stellar } from "@baret/content";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { Component as NearPage } from "./NearPage.js";
import { Component as StellarPage } from "./StellarPage.js";

afterEach(() => vi.unstubAllGlobals());

it.each([
  ["/near", NearPage, near.requests],
  ["/stellar", StellarPage, stellar.requests],
] as const)("%s tells a rate limit from an API that did not answer", async (_, Page, copy) => {
  const status = { now: 429 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("", { status: status.now })),
  );
  render(<Page />, { wrapper: MemoryRouter });
  const button = screen.getAllByText(copy.ask)[0] as HTMLElement;
  fireEvent.click(button);
  await screen.findByText(`${common.rateLimited.title}.`);
  expect(screen.queryByText(copy.failed)).toBeNull();
  status.now = 503;
  fireEvent.click(button);
  await screen.findByText(copy.failed);
});
