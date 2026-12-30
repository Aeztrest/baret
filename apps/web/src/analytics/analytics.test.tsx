import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const tool = {
  identify: vi.fn(),
  capture: vi.fn(),
  reset: vi.fn(),
  stopSessionRecording: vi.fn(),
  startSessionRecording: vi.fn(),
  opt_out_capturing: vi.fn(),
  opt_in_capturing: vi.fn(),
  has_opted_out_capturing: vi.fn(() => false),
  set_config: vi.fn(),
};
const connect = vi.fn(() => tool);
vi.mock("./client.js", () => ({ connect }));

/** A page load: fresh modules, as in a browser. */
async function load(key = "phc_test", hydrate = false) {
  vi.resetModules();
  vi.stubEnv("VITE_POSTHOG_KEY", key);
  const consent = await import("../consent/consent.js");
  const analytics = await import("./analytics.js");
  const page = () => analytics.useAnalytics();
  if (hydrate) renderHook(page, { hydrate: true, container: document.createElement("div") });
  else renderHook(page);
  return { ...consent, ...analytics };
}
const settle = () => new Promise((r) => setTimeout(r, 20));

beforeEach(() => {
  vi.clearAllMocks();
  // biome-ignore lint/suspicious/noDocumentCookie: clears the answer between tests
  document.cookie = "baret_consent=; Path=/; Max-Age=0";
  window.history.replaceState(null, "", "/account");
});
afterEach(() => vi.unstubAllEnvs());

it.each(["necessary", "none"] as const)("never loads after %s, or before an answer", async (no) => {
  const page = await load();
  page.track("signed_in");
  page.customer("ezgin");
  page.choose(no);
  page.track("api_key_created");
  await settle();
  expect(connect).not.toHaveBeenCalled();
});

it("loads after a yes, and knows a customer who signed in before it", async () => {
  const page = await load();
  page.customer("ezgin");
  page.choose("all");
  page.track("api_key_created");
  await settle();
  expect(connect).toHaveBeenCalledTimes(1);
  expect(tool.identify).toHaveBeenCalledWith("ezgin");
  expect(tool.capture).toHaveBeenCalledWith("api_key_created", undefined);
});

it("stops, and clears what the tool stored, when the yes is withdrawn", async () => {
  const page = await load();
  page.choose("all");
  await settle();
  window.localStorage.setItem("ph_phc_test_posthog", "{}");
  page.choose("none");
  await settle();
  expect(tool.stopSessionRecording).toHaveBeenCalled();
  expect(tool.opt_out_capturing).toHaveBeenCalled();
  expect(window.localStorage.getItem("ph_phc_test_posthog")).toBeNull();
  page.track("api_key_created");
  await settle();
  expect(tool.capture).not.toHaveBeenCalled();
});

it("does not load on a page with a token, or without a project key", async () => {
  window.history.replaceState(null, "", "/approve");
  (await load()).choose("all");
  await settle();
  window.history.replaceState(null, "", "/");
  (await load("")).choose("all");
  await settle();
  expect(connect).not.toHaveBeenCalled();
});

// The site is prerendered: React's first pass on a page uses the server's answer ("not
// allowed"), and clearing on that made every page load a new visitor (seen live, 2026-12-30).
it("keeps the visitor's identity when a prerendered page is taken over", async () => {
  // biome-ignore lint/suspicious/noDocumentCookie: an answer given on an earlier page
  document.cookie = "baret_consent=1.all; Path=/";
  window.localStorage.setItem("ph_phc_test_posthog", "visitor");
  await load("phc_test", true);
  await settle();
  expect(connect).toHaveBeenCalledTimes(1);
  expect(window.localStorage.getItem("ph_phc_test_posthog")).toBe("visitor");
});
