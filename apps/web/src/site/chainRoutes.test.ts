import { chainPages } from "@baret/content";
import { describe, expect, it } from "vitest";
import { cases } from "../benchmark/cases.js";
import samples from "../docs/chain-samples.json";
import { routes } from "../routes.js";
import { chainPath } from "./chainRoutes.js";
import { CHAINS, NEXT } from "./chains.js";

describe("chain pages", () => {
  it("every chain the API serves has one, and no other chain does", () => {
    expect(CHAINS.filter((c) => !chainPath(c.id)).map((c) => c.id)).toEqual([]);
    expect(NEXT.filter((c) => chainPath(c.id)).map((c) => c.id)).toEqual([]);
  });

  it.each(Object.entries(chainPages.pages))(
    "%s names its chain as the registry does, with a sample and results of its own",
    (key, page) => {
      const chain = CHAINS.find((c) => c.id === page.chain);
      expect(chain?.name).toBe(page.name);
      expect(chainPath(page.chain)).toBe(routes[key as keyof typeof routes].path);
      expect(samples[page.chain as keyof typeof samples].body.chain).toBe(page.chain);
      expect(cases.some((c) => c.chain === page.chain)).toBe(true);
    },
  );

  it("say something of their own", () => {
    const pages = Object.values(chainPages.pages);
    expect(new Set(pages.map((p) => p.body)).size).toBe(pages.length);
  });
});
