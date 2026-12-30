/**
 * Renders scripts/readme.html into docs/assets: the pictures of the README and of the npm page.
 * Run by hand when a picture changes, with Playwright as in og.mjs (PLAYWRIGHT_CORE).
 */
import { fileURLToPath, pathToFileURL } from "node:url";

const { chromium } = await import(process.env.PLAYWRIGHT_CORE ?? "playwright-core");
const here = (p) => fileURLToPath(new URL(p, import.meta.url));

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1200, height: 1100 },
  deviceScaleFactor: 2,
});
await page.goto(pathToFileURL(here("./readme.html")).href);
await page.evaluate(() => document.fonts.ready);
for (const [id, file] of [
  ["hero", "readme-hero.png"],
  ["how", "readme-how-it-works.png"],
]) {
  await page
    .locator(`#${id}`)
    .screenshot({ path: here(`../../../docs/assets/${file}`), omitBackground: true });
}
await browser.close();
