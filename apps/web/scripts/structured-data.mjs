/**
 * Structured data (schema.org JSON-LD) for each indexed page, from the same copy the page
 * shows: a search engine is never told something a visitor cannot read. No rating, review or
 * price that does not exist. Written into the static head by head.mjs; it stays in the live
 * document, because a crawler that runs scripts reads it there.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { common } from "../../../packages/content/src/shared/common.content.ts";
import { benchmark } from "../../../packages/content/src/web/benchmark.content.ts";
import { chainPages } from "../../../packages/content/src/web/chains.content.ts";
import { API_BASE, docs } from "../../../packages/content/src/web/docs.content.ts";
import { GUIDE_KEYS, guides } from "../../../packages/content/src/web/guides.content.ts";
import { home } from "../../../packages/content/src/web/home.content.ts";
import { integrations } from "../../../packages/content/src/web/integrations.content.ts";
import { legal } from "../../../packages/content/src/web/legal.content.ts";
import { pricing } from "../../../packages/content/src/web/pricing.content.ts";
import { x402 } from "../../../packages/content/src/web/x402.content.ts";
import summary from "../src/benchmark/summary.json";
import notServed from "../src/site/not-served.json";

const REPO = "https://github.com/Aeztrest/baret";
const RAW = "https://raw.githubusercontent.com/Aeztrest/baret/main";

/** The chains the API serves, by name, as the page lists them (src/site/chains.ts). */
const REGISTRY = join(import.meta.dirname, "../../../packages/chains/chains");
const chains = readdirSync(REGISTRY)
  .filter((file) => file.endsWith(".json"))
  .map((file) => JSON.parse(readFileSync(join(REGISTRY, file), "utf8")))
  .filter((chain) => !notServed.includes(chain.id))
  .sort((a, b) => a.name.localeCompare(b.name));

const day = (value) => new Date(value).toISOString().slice(0, 10);
/** "Last updated 29 December 2026" to an ISO day. */
const legalDay = (page) => day(`${page.updated.replace("Last updated ", "")} UTC`);

/**
 * The day a page's content last changed, only where the content itself says so. The sitemap
 * leaves lastmod out for the others: a build date there would be wrong, and a crawler that
 * catches a wrong lastmod stops trusting all of them.
 */
export const LAST_CHANGED = {
  benchmark: day(summary.at),
  integrations: integrations.updated,
  ...Object.fromEntries(Object.keys(chainPages.pages).map((key) => [key, chainPages.updated])),
  ...Object.fromEntries(GUIDE_KEYS.map((key) => [key, guides[key].updated])),
  x402: x402.updated,
  privacy: legalDay(legal.privacy),
  terms: legalDay(legal.terms),
  refunds: legalDay(legal.refunds),
};

const faq = (id, items) => ({
  "@type": "FAQPage",
  "@id": id,
  mainEntity: items.map(({ q, a }) => ({
    "@type": "Question",
    name: q,
    acceptedAnswer: { "@type": "Answer", text: a },
  })),
});

/** What a page is about, beside the WebPage node every page has. */
function own(key, { site, url, description }) {
  const org = { "@id": `${site}/#organization` };
  switch (key) {
    case "home":
      return [
        {
          "@type": "SoftwareApplication",
          "@id": `${site}/#software`,
          name: "Baret",
          url: `${site}/`,
          description: home.meta.description,
          applicationCategory: "SecurityApplication",
          operatingSystem: "Any",
          offers: { "@type": "Offer", price: "0", priceCurrency: "USD", url: `${site}/pricing` },
          publisher: org,
        },
      ];
    case "docs":
      return [
        {
          "@type": "WebAPI",
          "@id": `${url}#api`,
          name: "Baret API",
          description,
          url: API_BASE,
          documentation: url,
          termsOfService: `${site}/terms`,
          provider: org,
        },
        {
          "@type": "TechArticle",
          "@id": `${url}#article`,
          headline: docs.title,
          description,
          about: { "@id": `${url}#api` },
          author: org,
          publisher: org,
        },
      ];
    case "integrations":
      return [
        {
          "@type": "TechArticle",
          "@id": `${url}#article`,
          headline: integrations.title,
          description,
          image: `${site}/og/integrations.png`,
          datePublished: integrations.published,
          dateModified: integrations.updated,
          author: org,
          publisher: org,
        },
        {
          "@type": "ItemList",
          "@id": `${url}#chains`,
          name: integrations.chains.title,
          numberOfItems: chains.length,
          itemListElement: chains.map(({ name }, i) => ({
            "@type": "ListItem",
            position: i + 1,
            name,
          })),
        },
      ];
    case "x402":
      return [
        {
          "@type": "TechArticle",
          "@id": `${url}#article`,
          headline: x402.title,
          description,
          image: `${site}/og/x402.png`,
          datePublished: x402.published,
          dateModified: x402.updated,
          author: org,
          publisher: org,
        },
        faq(`${url}#questions`, x402.questions.items),
      ];
    case "security":
    case "limits":
    case "compare":
    case "langchain":
    case "openaiAgents":
    case "claudeAgent":
    case "agentkit":
    case "about": {
      const guide = guides[key];
      return [
        {
          "@type": key === "about" ? "Article" : "TechArticle",
          "@id": `${url}#article`,
          headline: guide.title,
          description,
          image: `${site}/og/${key}.png`,
          datePublished: guide.published,
          dateModified: guide.updated,
          ...(key === "about" ? { about: org } : {}),
          author: org,
          publisher: org,
        },
        faq(`${url}#questions`, guide.questions.items),
      ];
    }
    case "pricing":
      return [faq(`${url}#questions`, pricing.questions.items)];
    case "benchmark":
      return [
        {
          "@type": "Dataset",
          "@id": `${url}#dataset`,
          name: "Baret transaction security benchmark",
          description: benchmark.meta.description,
          url,
          version: summary.fingerprint,
          dateModified: summary.at,
          license: `${REPO}/blob/main/LICENSE`,
          isAccessibleForFree: true,
          creator: org,
          distribution: {
            "@type": "DataDownload",
            encodingFormat: "application/json",
            contentUrl: `${RAW}/apps/api/benchmark/cases.json`,
          },
        },
      ];
    default:
      return [];
  }
}

/** The JSON-LD script of one page. Needs absolute URLs, so a build without a site has none. */
export function structuredData({ key, path, title, description, site }) {
  if (!site) return "";
  const url = `${site}${path}`;
  const graph = [
    {
      "@type": "Organization",
      "@id": `${site}/#organization`,
      name: "Baret",
      url: `${site}/`,
      description: guides.about.meta.description,
      slogan: common.brand.tagline,
      knowsAbout: [
        "Agentic payment security",
        "AI agent wallets",
        "x402",
        "Transaction simulation",
      ],
      logo: { "@type": "ImageObject", url: `${site}/icon-512.png`, width: 512, height: 512 },
      sameAs: [REPO, common.brand.x.url],
    },
    {
      "@type": "WebSite",
      "@id": `${site}/#website`,
      name: "Baret",
      url: `${site}/`,
      inLanguage: "en",
      publisher: { "@id": `${site}/#organization` },
    },
    {
      "@type": key === "about" ? "AboutPage" : "WebPage",
      "@id": `${url}#page`,
      url,
      name: title,
      description,
      inLanguage: "en",
      isPartOf: { "@id": `${site}/#website` },
      ...(LAST_CHANGED[key] ? { dateModified: LAST_CHANGED[key] } : {}),
      ...(key === "home" ? {} : { breadcrumb: { "@id": `${url}#breadcrumb` } }),
    },
    ...(key === "home"
      ? []
      : [
          {
            "@type": "BreadcrumbList",
            "@id": `${url}#breadcrumb`,
            itemListElement: [
              { name: "Baret", item: `${site}/` },
              ...(key in chainPages.pages
                ? [{ name: integrations.chains.title, item: `${site}/integrations` }]
                : []),
              { name: title.replace(/ · Baret$/, ""), item: url },
            ].map((item, i) => ({ "@type": "ListItem", position: i + 1, ...item })),
          },
        ]),
    ...own(key, { site, url, description }),
  ];
  const json = JSON.stringify({ "@context": "https://schema.org", "@graph": graph });
  return `<script type="application/ld+json">${json.replaceAll("<", "\\u003c")}</script>`;
}
