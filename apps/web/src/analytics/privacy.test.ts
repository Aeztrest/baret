import { describe, expect, it } from "vitest";
import {
  bareUrl,
  clean,
  isTokenPath,
  maskAttribute,
  maskText,
  posthogConfig,
  projectKey,
} from "./privacy.js";

const SECRET = "bk_secret";

describe("what may leave the browser", () => {
  it("cuts queries and fragments from every address, keys and nested values too", () => {
    const event = {
      properties: {
        $referrer: `https://a.com/x?q=${SECRET}`,
        $heatmap_data: { [`https://usebaret.com/docs#${SECRET}`]: [{ x: 1 }] },
        $elements: [{ attr__href: `https://b.com/#${SECRET}` }],
        count: 2,
      },
      $set_once: { $initial_current_url: `https://usebaret.com/?t=${SECRET}` },
    };
    const sent = JSON.stringify(clean(event));
    expect(sent).not.toContain(SECRET);
    expect(sent).toContain('"https://usebaret.com/docs":[{"x":1}]');
    expect(bareUrl(`https://a.com/p?x=1\n${SECRET}#y`)).toBe("https://a.com/p");
  });

  it("sends from the two live addresses only", () => {
    for (const host of ["usebaret.com", "app.usebaret.com"])
      expect(projectKey(undefined, host)).toMatch(/^phc_/);
    for (const host of ["localhost", "baret-git-x.vercel.app", "usebaret.com.evil.io"])
      expect(projectKey(undefined, host)).toBe("");
    expect(projectKey("", "usebaret.com")).toBe("");
  });

  // Each of these is a setting PostHog's project page could otherwise turn on.
  it("does not leave the recorder's reach to the project's settings", () => {
    const config = posthogConfig("https://eu.i.posthog.com");
    expect(config.enable_recording_console_log).toBe(false);
    expect(config.capture_performance).toBe(false);
    expect(config.capture_exceptions).toBe(false);
    expect(config.disable_external_dependency_loading).toBe(true);
    expect(config.session_recording).toMatchObject({
      maskAllInputs: true,
      maskTextSelector: "*",
      recordBody: false,
      recordHeaders: false,
      captureCanvas: { recordCanvas: false },
    });
  });

  it("captures nothing on a page that carries a token", () => {
    expect(isTokenPath("/approve")).toBe(true);
    expect(isTokenPath("/account/confirm-email/")).toBe(true);
    expect(isTokenPath("/account")).toBe(false);
  });

  it("masks the dashboard's words and attributes, and keeps its layout", () => {
    expect(maskText("Agent 0xabc", "/account")).toBe("***** *****");
    for (const name of ["title", "href", "aria-label", "value", "placeholder", "data-label", "id"])
      expect(maskAttribute(name, SECRET, "/account")).toBe("*");
    expect(maskAttribute("class", "panel", "/account")).toBe("panel");
    expect(maskText("Pricing", "/pricing")).toBe("Pricing");
    expect(maskAttribute("href", `/docs?x=${SECRET}`, "/pricing")).toBe("/docs");
  });
});
