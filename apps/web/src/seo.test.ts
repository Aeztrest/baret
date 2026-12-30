// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  benchmark,
  brand,
  CONTROLLER,
  chainPages,
  common,
  docs,
  GUIDE_KEYS,
  guides,
  home,
  integrations,
  kvkk,
  legal,
  near,
  pricing,
  stellar,
  x402,
} from "@baret/content";
import { describe, expect, it } from "vitest";
import { llmsFull } from "../scripts/llms-full.mjs";
import { CARDS } from "../scripts/og-cards.mjs";
import { indexedRoutes, unlistedRoutes } from "../scripts/route-heads.mjs";
import { LAST_CHANGED, structuredData } from "../scripts/structured-data.mjs";
import { headFor } from "./layouts/RootLayout.js";
import { routeObjects } from "./router.js";
import { routes } from "./routes.js";
import { SITE_HOST } from "./site/hosts.js";

/** What a search result shows for each page, and what tells a crawler which pages exist. */
const PUBLIC = join(import.meta.dirname, "../public");
const SITE = `https://${SITE_HOST}`;
const source = readFileSync(join(import.meta.dirname, "routes.ts"), "utf8");

const DESCRIPTIONS: Record<string, string> = {
  home: home.meta.description,
  docs: docs.meta.description,
  pricing: pricing.meta.description,
  benchmark: benchmark.meta.description,
  ...Object.fromEntries(
    Object.entries(chainPages.pages).map(([key, page]) => [key, page.meta.description]),
  ),
  ...Object.fromEntries(GUIDE_KEYS.map((key) => [key, guides[key].meta.description])),
  integrations: integrations.meta.description,
  x402: x402.meta.description,
  brand: brand.meta.description,
  near: near.meta.description,
  stellar: stellar.meta.description,
  privacy: legal.privacy.meta.description,
  kvkk: kvkk.meta.description,
  terms: legal.terms.meta.description,
  refunds: legal.refunds.meta.description,
};
const indexed = Object.entries(routes)
  .filter(([, r]) => !headFor(r.path).noindex)
  .map(([key, r]) => ({ key, path: r.path, title: r.title }));

describe("pages in search", () => {
  it("are the ones with a description, and the build agrees with the live head", () => {
    expect(indexed.map((r) => r.key).sort()).toEqual(Object.keys(DESCRIPTIONS).sort());
    expect(["home", ...indexedRoutes(source).map((r) => r.key)].sort()).toEqual(
      indexed.map((r) => r.key).sort(),
    );
  });

  it("leave the dashboard and approvals out", () => {
    const keys = unlistedRoutes(source).map((r) => r.key);
    expect(keys).toEqual(expect.arrayContaining(["account", "approve", "confirmEmail"]));
  });

  it.each(indexed)("$path has a title and a description that fit a result", ({ key, title }) => {
    expect(title.length).toBeLessThanOrEqual(60);
    expect(title).toContain("Baret");
    const description = DESCRIPTIONS[key] ?? "";
    expect(description.length).toBeGreaterThanOrEqual(70);
    expect(description.length).toBeLessThanOrEqual(160);
  });

  it("have titles and descriptions of their own", () => {
    expect(new Set(indexed.map((r) => r.title)).size).toBe(indexed.length);
    expect(new Set(Object.values(DESCRIPTIONS)).size).toBe(indexed.length);
  });

  it("keep the title in the copy and in the registry the same", () => {
    expect(routes.near.title).toBe(near.meta.title);
    expect(routes.stellar.title).toBe(stellar.meta.title);
  });

  it.each(indexed.filter((r) => r.key !== "home"))(
    "$path carries its description after a client-side navigation too",
    async ({ key, path }) => {
      const route = routeObjects[0]?.children?.find((r) => r.path === path.slice(1));
      const loaded = typeof route?.lazy === "function" ? await route.lazy() : route;
      expect((loaded?.handle as { description?: string })?.description).toBe(DESCRIPTIONS[key]);
    },
    30_000,
  );
});

describe("structured data", () => {
  it.each(indexed)(
    "$path is one valid graph with no dangling reference",
    ({ key, path, title }) => {
      const html = structuredData({
        key,
        path,
        title,
        description: DESCRIPTIONS[key] ?? "",
        site: SITE,
      });
      const graph = JSON.parse(html.replace(/^<script[^>]*>|<\/script>$/g, ""))["@graph"];
      const ids = new Set(graph.map((n: { "@id": string }) => n["@id"]));
      expect(ids.size).toBe(graph.length);
      // A node with only an @id points at another one in the graph.
      const check = (value: unknown): void => {
        if (!value || typeof value !== "object") return;
        const keys = Object.keys(value);
        if (keys.length === 1 && keys[0] === "@id") {
          expect(ids).toContain((value as { "@id": string })["@id"]);
        }
        for (const inner of Object.values(value)) check(inner);
      };
      check(graph);
    },
  );

  it("dates pages only with real days", () => {
    for (const day of Object.values(LAST_CHANGED)) expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("files a crawler asks for", () => {
  it("has every share card and icon the heads name", () => {
    const manifest = JSON.parse(readFileSync(join(PUBLIC, "site.webmanifest"), "utf8"));
    const files = [
      "/og.png",
      "/favicon.ico",
      "/apple-touch-icon.png",
      ...Object.values(CARDS).map((c) => c.file),
      ...manifest.icons.map((i: { src: string }) => i.src),
    ];
    expect(files.filter((f) => !existsSync(join(PUBLIC, f)))).toEqual([]);
  });

  it("lists every indexed page in llms.txt, and nothing that is not there", () => {
    const text = readFileSync(join(PUBLIC, "llms.txt"), "utf8");
    const linked = [...text.matchAll(/\]\(https:\/\/usebaret\.com(\/[^)#]*)/g)].map((m) => m[1]);
    expect(linked.sort()).toEqual(indexed.map((r) => r.path).sort());
  });

  it("writes every guide into llms-full.txt, with its address", () => {
    const text = llmsFull("https://usebaret.com");
    for (const key of GUIDE_KEYS) {
      expect(text).toContain(`## ${guides[key].title}\n\nhttps://usebaret.com${routes[key].path} `);
    }
    expect(text).not.toContain("undefined");
  });

  it("does not block a noindex page in robots.txt, where the tag could not be read", () => {
    const blocked = [
      ...readFileSync(join(PUBLIC, "robots.txt"), "utf8").matchAll(/^Disallow: (\S+)/gm),
    ].map((m) => m[1] ?? "");
    const paths = Object.values(routes).map((r) => r.path);
    expect(paths.filter((p) => blocked.some((b) => p.startsWith(b)))).toEqual([]);
  });
});

describe("what a seller has to show (Paddle's domain review)", () => {
  const company = common.footer.groups.flatMap((g) => g.links as readonly { href: string }[]);
  it("links the terms, the privacy and refund policies and an address in the footer", () => {
    const hrefs = company.map((l) => l.href);
    for (const href of ["/terms", "/privacy", "/refunds", legal.contact.href, "/pricing"]) {
      expect(hrefs, href).toContain(href);
    }
  });

  it("names the seller in the terms", () => {
    expect(JSON.stringify(legal.terms)).toContain(CONTROLLER.name);
  });
});

describe("the Turkish notice", () => {
  // The two texts state the same facts in two languages, so a provider added to one alone is a gap.
  it("names every provider the privacy policy names", () => {
    const policy = JSON.stringify(legal.privacy);
    const notice = JSON.stringify(kvkk.sections);
    for (const name of ["Render", "Vercel", "Cloudflare", "ZeptoMail", "Sentry", "PostHog"]) {
      expect(policy, name).toContain(name);
      expect(notice, name).toContain(name);
    }
  });
});
