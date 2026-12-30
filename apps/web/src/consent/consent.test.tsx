import { common } from "@baret/content";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";
import { CookieConsent, CookieSettings } from "./CookieConsent.js";
import { analyticsAllowed, consentCookie, parseConsent, resetConsent } from "./consent.js";

const { title, choices, settings } = common.cookies;
const page = () =>
  render(
    <MemoryRouter>
      <CookieSettings className="" />
      <CookieConsent />
    </MemoryRouter>,
  );
const question = () => screen.queryByRole("region", { name: title });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  // biome-ignore lint/suspicious/noDocumentCookie: clears the answer between tests
  document.cookie = "baret_consent=; Path=/; Max-Age=0";
  resetConsent();
});

describe("the cookie question", () => {
  it.each([
    ["all", true],
    ["necessary", false],
    ["none", false],
  ] as const)("%s is remembered, and allows analytics: %s", (choice, allowed) => {
    const first = page();
    expect(question()).not.toBeNull();
    expect(analyticsAllowed()).toBe(false);
    press(choices[choice]);
    expect(question()).toBeNull();
    first.unmount();

    // The next page load reads the cookie.
    resetConsent();
    page();
    expect(question()).toBeNull();
    expect(analyticsAllowed()).toBe(allowed);
  });

  it("does not take the focus on a first visit", () => {
    page();
    expect(document.activeElement).toBe(document.body);
  });

  it("opens again from the footer, and an accept can be withdrawn", () => {
    page();
    press(choices.all);
    const button = screen.getByRole("button", { name: settings });
    button.focus();
    press(settings);
    expect(document.activeElement).toBe(question());
    press(choices.none);
    expect(analyticsAllowed()).toBe(false);
    expect(document.activeElement).toBe(button);
  });
});

describe("the consent cookie", () => {
  it("is shared by the site and the dashboard, and by nobody else", () => {
    expect(consentCookie("all", "usebaret.com", true)).toContain("Domain=usebaret.com; Secure");
    expect(consentCookie("all", "app.usebaret.com", true)).toContain("Domain=usebaret.com");
    expect(consentCookie("all", "notusebaret.com", true)).not.toContain("Domain");
    expect(consentCookie("all", "localhost", false)).not.toMatch(/Domain|Secure/);
  });

  it("counts an unknown, broken or outdated answer as no answer", () => {
    expect(parseConsent("a=b; baret_consent=1.all")).toBe("all");
    for (const bad of ["", "baret_consent", "baret_consent=0.all", "baret_consent=1.yes"])
      expect(parseConsent(bad)).toBeNull();
  });
});
