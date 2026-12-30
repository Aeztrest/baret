/**
 * The share card of each page that has its own: the page's headline on the brand's card.
 * scripts/og.mjs draws them into public/og, route-heads.mjs names them in the page's head, and
 * src/seo.test.ts checks that every file is there. The legal and brand pages use the logo card
 * (og.png). A changed headline needs `node scripts/og.mjs` again.
 */
import { benchmark } from "../../../packages/content/src/web/benchmark.content.ts";
import { chainPages } from "../../../packages/content/src/web/chains.content.ts";
import { docs } from "../../../packages/content/src/web/docs.content.ts";
import { GUIDE_KEYS, guides } from "../../../packages/content/src/web/guides.content.ts";
import { home } from "../../../packages/content/src/web/home.content.ts";
import { integrations } from "../../../packages/content/src/web/integrations.content.ts";
import { near } from "../../../packages/content/src/web/near.content.ts";
import { pricing } from "../../../packages/content/src/web/pricing.content.ts";
import { stellar } from "../../../packages/content/src/web/stellar.content.ts";
import { x402 } from "../../../packages/content/src/web/x402.content.ts";

const card = (key, headline) => ({
  file: `/og/${key}.png`,
  headline,
  alt: `The Baret logo above the words: ${headline}`,
});

export const CARDS = {
  home: card("home", home.hero.title),
  docs: card("docs", docs.title),
  pricing: card("pricing", pricing.title),
  benchmark: card("benchmark", benchmark.title),
  integrations: card("integrations", integrations.title),
  ...Object.fromEntries(
    Object.entries(chainPages.pages).map(([key, { name }]) => [
      key,
      card(key, chainPages.shared.title.replace("{chain}", name)),
    ]),
  ),
  ...Object.fromEntries(GUIDE_KEYS.map((key) => [key, card(key, guides[key].title)])),
  x402: card("x402", x402.title),
  near: card("near", near.hero.title),
  stellar: card("stellar", stellar.hero.title),
};
