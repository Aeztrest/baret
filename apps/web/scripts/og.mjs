/**
 * Renders scripts/og.html into public/og.png at 1200 x 630 (IMPROVE G3),
 * and public/apple-touch-icon.png at 180 x 180 (G2): the ink mark on a
 * square orange plate, no rounding (BRAND section 10, extension icon rule).
 * It also draws each page's own card (og-cards.mjs) into public/og, the square icons for the
 * manifest and the structured data's logo (192 and 512), and favicon.ico (48).
 * Run by hand when the brand or a page's headline changes: `node scripts/og.mjs`. Needs a
 * Playwright install; set PLAYWRIGHT_CORE to its index.mjs if it is not
 * resolvable from here. The PNG is committed; nothing runs at build time.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CARDS } from "./og-cards.mjs";

const core = process.env.PLAYWRIGHT_CORE ?? "playwright-core";
const { chromium } = await import(core);
const here = (p) => fileURLToPath(new URL(p, import.meta.url));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.goto(pathToFileURL(here("./og.html")).href);
await page.evaluate(() => document.fonts.ready);
await page.locator("#card").screenshot({ path: here("../public/og.png") });

await mkdir(here("../public/og"), { recursive: true });
for (const { file, headline } of Object.values(CARDS)) {
  await page.evaluate((text) => {
    document.getElementById("card").classList.add("page");
    // A word with a hyphen ("C-Chain") stays on one line.
    const words = text.split(" ").map((word) => {
      const span = document.createElement("span");
      span.style.whiteSpace = "nowrap";
      span.textContent = word;
      return span;
    });
    document
      .getElementById("headline")
      .replaceChildren(...words.flatMap((word, i) => (i ? [" ", word] : [word])));
  }, headline);
  await page.evaluate(() => document.fonts.ready);
  await page.locator("#card").screenshot({ path: here(`../public${file}`) });
}

// The mark spans 58 x 35 units of its 64 grid; two thirds of the plate leaves
// a margin of a sixth either side. The visor cut shows the orange plate.
const icon = async (size) => {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<body style="margin:0"><div id="icon" style="width:${size}px;height:${size}px;display:grid;place-items:center;background:#ff4f00">
<svg width="${(size * 2) / 3}" viewBox="3 14 58 35" xmlns="http://www.w3.org/2000/svg"><path fill="#121316" fill-rule="evenodd" d="M13 38C13 22.5 21 14 32 14s19 8.5 19 24ZM21 27v4h22v-4Z"/><path fill="#121316" d="M6 41h52l3 3.5-3 4.5H6l-3-4.5Z"/></svg></div></body>`);
  return page.locator("#icon").screenshot();
};
await writeFile(here("../public/apple-touch-icon.png"), await icon(180));
await writeFile(here("../public/icon-192.png"), await icon(192));
await writeFile(here("../public/icon-512.png"), await icon(512));

// An .ico may hold a PNG as it is: a 6-byte header, one 16-byte entry, the picture.
const png = await icon(48);
const head = Buffer.alloc(22);
head.writeUInt16LE(1, 2); // an icon, not a cursor
head.writeUInt16LE(1, 4); // one picture
head.writeUInt8(48, 6);
head.writeUInt8(48, 7);
head.writeUInt16LE(1, 10); // colour planes
head.writeUInt16LE(32, 12); // bits a pixel
head.writeUInt32LE(png.length, 14);
head.writeUInt32LE(22, 18); // where the picture starts
await writeFile(here("../public/favicon.ico"), Buffer.concat([head, png]));
await browser.close();
