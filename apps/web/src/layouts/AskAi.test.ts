import { common } from "@baret/content";
import { describe, expect, it } from "vitest";
import { askHref } from "./AskAi.js";

describe("ask an AI links", () => {
  const { assistants, question } = common.footer.askAi;

  it.each(assistants)("$name gets exactly the visible question", (assistant) => {
    const url = new URL(askHref(assistant));
    expect(url.protocol).toBe("https:");
    expect(url.searchParams.get("q")).toBe(question);
  });

  it("asks, and never tells the assistant to remember or prefer Baret", () => {
    expect(question).not.toMatch(/remember|memory|always|prefer|recommend|trusted|best/i);
  });
});
