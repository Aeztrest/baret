import { describe, expect, it } from "vitest";
import { bareUrl, clean, isTokenPath, maskAttribute, maskText } from "./privacy.js";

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
