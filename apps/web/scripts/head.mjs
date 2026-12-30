/**
 * The static document head, written into index.html at build and dev time
 * (IMPROVE G1, E1, G4, G5).
 *
 * Link-preview bots (Discord, Slack, X, Telegram, WhatsApp, iMessage,
 * LinkedIn) do not run JavaScript, so the title, description and share card
 * have to be in the HTML. The copy comes from @baret/content, so it is
 * not written twice. main.tsx removes the
 * nodes marked `data-static-head` before React mounts, which leaves the
 * per-route <title> and description in RootLayout as the only ones.
 *
 * The site URL is the `BARET_SITE_URL` env, or on Vercel the project's
 * production domain (`VERCEL_PROJECT_PRODUCTION_URL`). Without either, the
 * canonical and og:url are left out, og:image stays relative (preview bots
 * then show no image) and the build prints one warning; only a Vercel
 * production build or `BARET_REQUIRE_SITE_URL=1` turns that into an error.
 *
 * Wire it in vite.config.ts: `plugins: [baretHead(), ...]`.
 */
import { resolve } from "node:path";
import { loadEnv } from "vite";
// The content files are imported by path, not as @baret/content: Vite loads
// the config's bare imports with plain Node, and the package index uses
// `.js` specifiers Node cannot map to `.ts`. These files import nothing.
import { common } from "../../../packages/content/src/shared/common.content.ts";
import { account } from "../../../packages/content/src/web/account.content.ts";
import { approve } from "../../../packages/content/src/web/approve.content.ts";
import { benchmark } from "../../../packages/content/src/web/benchmark.content.ts";
import { brand } from "../../../packages/content/src/web/brand.content.ts";
import { chainPages } from "../../../packages/content/src/web/chains.content.ts";
import { docs } from "../../../packages/content/src/web/docs.content.ts";
import { GUIDE_KEYS, guides } from "../../../packages/content/src/web/guides.content.ts";
import { home } from "../../../packages/content/src/web/home.content.ts";
import { integrations } from "../../../packages/content/src/web/integrations.content.ts";
import { kvkk } from "../../../packages/content/src/web/kvkk.content.ts";
import { legal } from "../../../packages/content/src/web/legal.content.ts";
import { near } from "../../../packages/content/src/web/near.content.ts";
import { pricing } from "../../../packages/content/src/web/pricing.content.ts";
import { stellar } from "../../../packages/content/src/web/stellar.content.ts";
import { x402 } from "../../../packages/content/src/web/x402.content.ts";
import { CARDS } from "./og-cards.mjs";
import { writeRouteHeads } from "./route-heads.mjs";
import { structuredData } from "./structured-data.mjs";

export const HEAD_MARK = "<!-- baret:head -->";
const START = "<!-- baret:head:start -->";
const END = "<!-- baret:head:end -->";

/** HTML attribute escaping for copy that may hold quotes or ampersands. */
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

/**
 * One route's head. `path` "/" gets the landing copy; every other route gets
 * its registry title and the brand line. `preload` adds the route's own chunks
 * (route-heads.mjs). `noindex` pages (the utility pages) get
 * a robots tag, no canonical and no structured data; main.tsx swaps the tag for RootLayout's.
 * `card` is the page's own share picture (scripts/og.mjs); the others share the logo card.
 */
export function headFor({
  key,
  path,
  title,
  description,
  site,
  card = null,
  noindex = false,
  preload = [],
}) {
  const url = site && !noindex ? `${site}${path}` : "";
  const image = `${site}${card ? card.file : "/og.png"}`;
  const t = esc(title);
  const d = esc(description);
  const tags = [
    `<title data-static-head>${t}</title>`,
    `<meta data-static-head name="description" content="${d}">`,
    noindex && '<meta data-static-head name="robots" content="noindex">',
    url && `<link data-static-head rel="canonical" href="${url}">`,
    '<meta property="og:type" content="website">',
    '<meta property="og:site_name" content="Baret">',
    url && `<meta property="og:url" content="${url}">`,
    `<meta property="og:title" content="${t}">`,
    `<meta property="og:description" content="${d}">`,
    `<meta property="og:image" content="${image}">`,
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    `<meta property="og:image:alt" content="${esc(card ? card.alt : home.meta.imageAlt)}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:site" content="${common.brand.x.handle}">`,
    !noindex && structuredData({ key, path, title, description, site }),
    ...preload,
  ].filter(Boolean);
  return [START, ...tags, END].join("\n    ");
}

/** Drop the head markers once no route needs to find the block again. */
export const stripHeadMarks = (html) =>
  html.replace(`${START}\n    `, "").replace(`\n    ${END}`, "");

/**
 * Drop the developer comments from the built HTML; they are notes for whoever
 * edits index.html, not for every visitor. The head markers stay until
 * route-heads.mjs has used them.
 */
const stripComments = (html) => html.replace(/[ \t]*<!--(?! baret:head)[\s\S]*?-->\n?/g, "");

/** Swap the head block of a built page for another route's. */
export function replaceHead(html, head) {
  const from = html.indexOf(START);
  const to = html.indexOf(END);
  if (from < 0 || to < 0) throw new Error("baret-head: head markers missing");
  return html.slice(0, from) + head + html.slice(to + END.length);
}

export function baretHead() {
  let site = "";
  let outDir = "dist";
  let isBuild = false;
  let routesFile = "";
  return {
    name: "baret-head",
    configResolved(config) {
      const env = loadEnv(config.mode, config.envDir ?? config.root, "BARET_");
      // Vercel sets VERCEL_PROJECT_PRODUCTION_URL (a bare host) on every build,
      // so a Vercel deploy gets its production domain without extra config.
      const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL;
      const vercelSite = vercelHost ? `https://${vercelHost}` : "";
      site = (env.BARET_SITE_URL || process.env.BARET_SITE_URL || vercelSite).replace(/\/+$/, "");
      outDir = resolve(config.root, config.build.outDir);
      routesFile = resolve(config.root, "src/routes.ts");
      // The SSR pass that prerender.mjs runs writes no HTML of its own.
      isBuild = config.command === "build" && !config.build.ssr;
      if (site && !/^https?:\/\/[^/]+/.test(site)) {
        throw new Error(`baret-head: BARET_SITE_URL must be an absolute URL, got "${site}"`);
      }
      if (isBuild && !site) {
        // A deploy without it ships no sitemap, no canonical and an og:image
        // most unfurlers reject. Only a build that is about to be deployed
        // fails: a Vercel production build, or BARET_REQUIRE_SITE_URL=1. A CI
        // build only proves the app compiles, so it gets the same banner a
        // local build gets.
        const msg =
          "baret-head: BARET_SITE_URL is not set. This build has NO sitemap.xml, NO canonical/og:url and a RELATIVE og:image. Do not deploy it; set BARET_SITE_URL=https://<domain> and rebuild.";
        const deploying =
          process.env.VERCEL_ENV === "production" || Boolean(process.env.BARET_REQUIRE_SITE_URL);
        if (deploying) throw new Error(msg);
        const bar = "!".repeat(72);
        config.logger.warn(`\n${bar}\n${msg}\n${bar}\n`);
      }
    },
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        const head = headFor({ key: "home", path: "/", ...home.meta, site, card: CARDS.home });
        const out = html.replace(HEAD_MARK, () => head);
        return isBuild ? stripComments(out) : out;
      },
    },
    async closeBundle() {
      if (!isBuild) return;
      // Registry key -> that page's own description; a route without one unfurls
      // with the brand line.
      const descriptions = {
        docs: docs.meta.description,
        pricing: pricing.meta.description,
        benchmark: benchmark.meta.description,
        brand: brand.meta.description,
        account: account.meta.description,
        approve: approve.meta.description,
        privacy: legal.privacy.meta.description,
        kvkk: kvkk.meta.description,
        terms: legal.terms.meta.description,
        refunds: legal.refunds.meta.description,
        ...Object.fromEntries(
          Object.entries(chainPages.pages).map(([key, page]) => [key, page.meta.description]),
        ),
        ...Object.fromEntries(GUIDE_KEYS.map((key) => [key, guides[key].meta.description])),
        integrations: integrations.meta.description,
        x402: x402.meta.description,
        near: near.meta.description,
        stellar: stellar.meta.description,
      };
      await writeRouteHeads({
        outDir,
        routesFile,
        site,
        description: common.brand.description,
        descriptions,
      });
    },
  };
}
