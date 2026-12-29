/**
 * Writes the files people download on /brand into public/assets/kit, and their list with sizes
 * into src/brand/kit.json (docs/BRAND.md §7). The logo outlines come from
 * packages/ui/src/brand/geometry.ts, so a file never differs from the logo on the site.
 *
 * Run by hand when the brand changes, then commit the result; nothing runs at build time:
 *   node apps/web/scripts/brand.mjs                 the logos, the pictures and the zip
 *   node apps/web/scripts/brand.mjs --film <url>    first records the board from a served site
 * Needs a Playwright install (PLAYWRIGHT_CORE: its index.mjs, if it is not resolvable from
 * here), `zip`, and ffmpeg for the film.
 */
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LOGO, logoPaths } from "../../../packages/ui/src/brand/geometry.ts";

const { chromium } = await import(process.env.PLAYWRIGHT_CORE ?? "playwright-core");
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const OUT = here("../public/assets/kit");
const FONTS = here("../../../packages/web-ui/fonts");
const ZIP = "baret-brand-kit.zip";

const ORANGE = "#ff4f00";
const INK = "#121316";
const CHALK = "#f8f8f5";
const NIGHT = "#0c0d0f";

/** What each file is painted with. `color-dark` is the one for a dark ground. */
const TONES = {
  color: { mark: ORANGE, word: INK },
  "color-dark": { mark: ORANGE, word: CHALK },
  ink: { mark: INK, word: INK },
  light: { mark: CHALK, word: CHALK },
};
/** The forms that hold one colour only need fewer files. */
const TONES_OF = {
  horizontal: ["color", "color-dark", "ink", "light"],
  stacked: ["color", "color-dark", "ink", "light"],
  mark: ["color", "ink", "light"],
  word: ["ink", "light"],
};
const PNG_WIDTH = { horizontal: 2400, stacked: 1600, mark: 1600, word: 2000 };

const svg = (width, height, inside, attrs = "") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"${attrs}><title>Baret</title>${inside}</svg>`;
const logo = (form, tone, attrs) =>
  svg(LOGO[form].width, LOGO[form].height, logoPaths(form, TONES[tone]), attrs);

mkdirSync(OUT, { recursive: true });
const write = (name, data) => writeFileSync(join(OUT, name), data);

const browser = await chromium.launch();

async function shoot(name, width, height, html, { scale = 1, clear = false } = {}) {
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: scale,
  });
  await page.setContent(
    `<style>html,body{margin:0}body{width:${width}px;height:${height}px;overflow:hidden}</style>${html}`,
  );
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(OUT, name), omitBackground: clear });
  await page.close();
}

/** The hex field as a still picture: the same characters every run. */
function field(width, height, clearX, clearY) {
  let seed = 7;
  const next = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const step = 17;
  let marks = "";
  for (let y = step; y < height + step; y += step + 5) {
    for (let x = 6; x < width; x += step - 3) {
      const away = Math.hypot((x - width / 2) / clearX, (y - height / 2) / clearY);
      const seen = Math.min(1, Math.max(0, away - 0.85) / 0.55);
      const roll = next();
      const char = "0123456789abcdefx"[Math.floor(next() * 17)];
      if (seen === 0) continue;
      const lit = roll > 0.965;
      marks += `<text x="${x}" y="${y}" fill="${lit ? ORANGE : "#edede8"}" opacity="${((lit ? 0.9 : 0.2) * seen).toFixed(2)}">${char}</text>`;
    }
  }
  const font = readFileSync(join(FONTS, "jetbrains-mono-400.woff2")).toString("base64");
  return `<style>@font-face{font-family:M;src:url(data:font/woff2;base64,${font})}</style>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" style="position:absolute;inset:0;background:${NIGHT};font:15px M">${marks}</svg>`;
}
const banner = (width, height, logoHeight) =>
  `${field(width, height, logoHeight * 4.2, logoHeight * 1.9)}<div style="position:absolute;inset:0;display:grid;place-items:center">${logo("horizontal", "color-dark", ` height="${logoHeight}"`)}</div>`;

/**
 * The board of the first screen, frame by frame: the page's clock is ours, so a slow machine
 * drops nothing. CSS animations do not follow the fake clock and are stepped on their own.
 */
async function film(url) {
  const FPS = 30;
  /** One full round of the board (HOLD in src/landing/PayeeBoard.tsx), so the film loops. */
  const FRAMES = Math.round(10.4 * FPS);
  const frames = mkdtempSync(join(tmpdir(), "baret-film-"));
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.clock.install({ time: 0 });
  await page.goto(url);
  await page.addStyleTag({
    content: `[data-site-header],.hero h1,.hero-in>p,.hero .actions,.hero-pause{display:none!important}
.board{--board-size:176px!important;--board-gap:9px!important}
.board .board-label{font-size:52px!important;margin-bottom:44px!important}
.hero{margin-top:0!important;padding-top:0!important;height:100vh}
main>*:not(.hero){display:none!important}
.hex-field{animation:none!important}::-webkit-scrollbar{display:none}`,
  });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForSelector(".hex-field canvas", { state: "attached" });
  await page.clock.pauseAt(20_000);
  const label = page.locator(".board-label");
  const first = "Your agent thinks";
  for (const wanted of [false, true]) {
    while ((await label.innerText()).startsWith(first) !== wanted) await page.clock.runFor(33);
  }
  for (let i = 0; i < FRAMES; i++) {
    if (i > 0) await page.clock.runFor(i % 3 === 0 ? 34 : 33);
    await page.evaluate(() => {
      for (const a of document.getAnimations()) {
        a.at = a.at === undefined ? 0 : a.at + 1000 / 30;
        a.pause();
        a.currentTime = a.at;
      }
    });
    await page.screenshot({
      path: join(frames, `${String(i).padStart(4, "0")}.jpg`),
      type: "jpeg",
      quality: 96,
    });
  }
  await page.close();
  const input = ["-v", "error", "-y", "-framerate", String(FPS), "-i", join(frames, "%04d.jpg")];
  execFileSync("ffmpeg", [
    ...input,
    ...["-c:v", "libx264", "-crf", "23", "-preset", "medium", "-pix_fmt", "yuv420p"],
    ...["-movflags", "+faststart", join(OUT, "baret-board.mp4")],
  ]);
  execFileSync("ffmpeg", [
    ...input,
    "-vf",
    "fps=10,scale=640:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=32[p];[b][p]paletteuse=dither=none",
    join(OUT, "baret-board.gif"),
  ]);
  // The poster: BLOCKED, standing still.
  execFileSync("ffmpeg", [
    ...["-v", "error", "-y", "-i", join(frames, `${String(FRAMES - 1).padStart(4, "0")}.jpg`)],
    ...["-vf", "scale=1280:-1", "-q:v", "3", join(OUT, "baret-board.jpg")],
  ]);
  rmSync(frames, { recursive: true, force: true });
}

for (const [form, tones] of Object.entries(TONES_OF)) {
  const { width, height } = LOGO[form];
  for (const tone of tones) {
    const name = `baret-${form}-${tone}`;
    write(`${name}.svg`, `${logo(form, tone)}\n`);
    const w = PNG_WIDTH[form];
    const h = Math.round((w * height) / width);
    await shoot(`${name}.png`, w, h, logo(form, tone, ` width="${w}" height="${h}"`), {
      clear: true,
    });
  }
}

// The profile picture: the ink mark on an orange plate, small enough for a round crop.
const plate = svg(
  100,
  100,
  `<path fill="${ORANGE}" d="M0 0h100v100H0Z"/><g transform="translate(21 32.5)">${logoPaths("mark", TONES.ink)}</g>`,
  ' width="1024" height="1024"',
);
write("baret-avatar.svg", `${plate}\n`);
await shoot("baret-avatar.png", 1024, 1024, plate);
await shoot("baret-x-banner.png", 1500, 500, banner(1500, 500, 104));
await shoot("baret-linkedin-cover.png", 1128, 191, banner(1128, 191, 56), { scale: 2 });

const at = process.argv.indexOf("--film");
if (at > 0) await film(process.argv[at + 1] ?? "http://localhost:4173/");
await browser.close();

write(
  "README.txt",
  `Baret brand files

color        orange mark, ink word: for light grounds
color-dark   orange mark, light word: for dark grounds
ink, light   one colour: for orange, for print and for engraving

SVG for anything that can take it, PNG (transparent) for the rest.
The rules and the colours: https://usebaret.com/brand
`,
);
const names = readdirSync(OUT)
  .filter((f) => f !== ZIP && !f.startsWith("."))
  .sort();
rmSync(join(OUT, ZIP), { force: true });
execFileSync("zip", ["-X", "-q", "-9", ZIP, ...names], { cwd: OUT });
mkdirSync(here("../src/brand"), { recursive: true });
const sizes = Object.fromEntries([...names, ZIP].map((n) => [n, statSync(join(OUT, n)).size]));
writeFileSync(here("../src/brand/kit.json"), `${JSON.stringify(sizes, null, 2)}\n`);
console.log(sizes);
