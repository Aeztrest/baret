import { common, home } from "@baret/content";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { PaymentCheck } from "./PaymentCheck.js";

const copy = home.check;
afterEach(() => vi.unstubAllGlobals());

it("opens on a labelled recorded answer, without a request", () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  render(<PaymentCheck />);
  expect(screen.getByText(common.verdicts.blocked.label)).toBeTruthy();
  expect(screen.getByText(/Recorded on 27 December 2026/)).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});

it("drops the answer when the payment is edited", () => {
  render(<PaymentCheck />);
  fireEvent.change(screen.getByLabelText(copy.inputs.amount), { target: { value: "2" } });
  expect(screen.getByText(copy.idle.title)).toBeTruthy();
  expect(screen.queryByText(common.verdicts.blocked.label)).toBeNull();
});

it("shows no answer as Blocked", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("", { status: 503 })),
  );
  render(<PaymentCheck />);
  fireEvent.click(screen.getByRole("radio", { name: new RegExp(copy.scenarios.match.name) }));
  expect(screen.getByText(common.verdicts.safe.label)).toBeTruthy();
  fireEvent.click(screen.getByText(copy.run));
  await screen.findByText(copy.unreachable.title);
  expect(screen.getByText(common.verdicts.blocked.label)).toBeTruthy();
});

it("shows a rate limit as not checked, never as a verdict", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("", { status: 429 })),
  );
  render(<PaymentCheck />);
  fireEvent.click(screen.getByText(copy.run));
  await screen.findByText(common.rateLimited.title);
  expect(screen.getByText(common.rateLimited.label)).toBeTruthy();
  expect(screen.queryByText(common.verdicts.blocked.label)).toBeNull();
  expect(screen.getByText(copy.run)).toBeTruthy();
});
