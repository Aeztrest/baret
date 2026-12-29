/**
 * The drawn logo: the only place its outlines are written (docs/BRAND.md §2). The Mark
 * component, the brand page and the downloadable files (apps/web/scripts/brand.mjs) all read
 * it. Nothing here imports anything, so a build script can load it with plain Node.
 */

/** The mark, cropped to the drawing: x 3 to 61, y 14 to 49 of its 64 unit grid. */
export const MARK_BOX = { x: 3, y: 14, width: 58, height: 35 } as const;
/** Dome: 38 wide, 24 tall. Flatter than a half circle, which is what makes it read as a helmet. */
export const DOME = "M13 38C13 22.5 21 14 32 14s19 8.5 19 24Z";
/** The slit, 22 by 4, as a hole in the dome (fill-rule evenodd): the ground shows through. */
export const SLIT = "M21 27v4h22v-4Z";
/** Brim: 52 wide, both ends chamfered 3 units. */
export const BRIM = "M6 41h52l3 3.5-3 4.5H6l-3-4.5Z";

/**
 * BARET in Big Shoulders Stencil Display 900 (OFL), kerned, +4% tracking, as outlines, so a
 * logo file needs no font. The capitals are 35 units tall: the height of the mark.
 */
export const WORD_BOX = { x: 1.75, y: 0, width: 104.82, height: 35 } as const;
export const WORD =
  "M10.5 35L10.5 29.23L10.72 29.23Q12.1 29.23 12.83 28.49Q13.56 27.76 13.56 26.38L13.56 24.06Q13.56 21.9 12.9 20.99Q12.23 20.08 10.72 20.08L10.5 20.08L10.5 14.31L10.72 14.31Q12.1 14.31 12.83 13.35Q13.56 12.4 13.56 10.68L13.56 8.18Q13.56 7.02 12.83 6.4Q12.1 5.78 10.72 5.78L10.5 5.78L10.5 0L10.72 0Q15.62 0 17.87 1.98Q20.13 3.96 20.13 8.53L20.13 9.71Q20.13 10.28 20.08 10.85Q19.95 13.23 19.02 14.65Q18.09 16.06 16.14 16.71L16.14 17.76Q18.16 18.42 19.1 19.85Q20.04 21.28 20.13 23.76Q20.17 24.48 20.17 25.09Q20.17 25.7 20.13 26.47Q19.93 31.02 17.77 33.01Q15.62 35 10.72 35ZM1.75 35L1.75 0L8.31 0L8.31 35ZM23.06 35L27.91 0L38.76 0L39.51 5.78L32.77 5.78L32.29 15.05L31.37 21.92L34.04 21.92L32.51 27.69L30.97 27.69L29.79 35ZM36.79 35L34.43 15.01L34.21 7.96L39.64 7.96L43.53 35ZM59.54 35L56.26 23.19L56.22 23.19L56.22 17.41L56.26 17.41Q57.64 17.41 58.34 16.78Q59.04 16.14 59.11 15.01Q59.17 13.93 59.19 12.76Q59.22 11.59 59.19 10.42Q59.17 9.25 59.11 8.18Q59.04 7.02 58.34 6.4Q57.64 5.78 56.26 5.78L56.22 5.78L56.22 0L56.26 0Q61.16 0 63.34 1.98Q65.52 3.96 65.67 8.53Q65.71 9.76 65.72 10.68Q65.73 11.59 65.72 12.51Q65.71 13.43 65.67 14.66Q65.47 20.13 62.26 21.96L66.37 35ZM47.47 35L47.47 0L54.03 0L54.03 35ZM70.66 35L70.66 0L77.22 0L77.22 35ZM79.36 35L79.36 29.23L85.79 29.23L85.79 35ZM79.36 20.08L79.36 14.31L85.36 14.31L85.36 20.08ZM79.36 5.78L79.36 0L85.79 0L85.79 5.78ZM94.41 35L94.41 7.96L100.97 7.96L100.97 35ZM88.77 5.78L88.77 0L106.57 0L106.57 5.78Z";

export type LogoForm = "horizontal" | "stacked" | "mark" | "word";

interface Part {
  readonly d: string;
  readonly ink: "mark" | "word";
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}
export interface Logo {
  readonly width: number;
  readonly height: number;
  readonly parts: readonly Part[];
}

const HAT = `${DOME}${SLIT}${BRIM}`;
const mark = (x: number, y: number, scale = 1): Part => ({
  d: HAT,
  ink: "mark",
  x: x - MARK_BOX.x * scale,
  y: y - MARK_BOX.y * scale,
  scale,
});
const word = (x: number, y: number): Part => ({
  d: WORD,
  ink: "word",
  x: x - WORD_BOX.x,
  y,
  scale: 1,
});

/** The four forms. Draw every part with fill-rule evenodd. */
export const LOGO: Readonly<Record<LogoForm, Logo>> = {
  // Side by side, both 35 tall, 10.5 between them.
  horizontal: { width: 173.32, height: 35, parts: [mark(0, 0), word(68.5, 0)] },
  // The mark at 1.4 times, centred over the word.
  stacked: { width: 104.82, height: 96, parts: [mark(11.81, 0, 1.4), word(0, 61)] },
  mark: { width: 58, height: 35, parts: [mark(0, 0)] },
  word: { width: 104.82, height: 35, parts: [word(0, 0)] },
};

/** One form as the inside of an svg whose viewBox is `0 0 width height`. */
export function logoPaths(form: LogoForm, ink: { mark: string; word: string }): string {
  return LOGO[form].parts
    .map(
      (p) =>
        `<path fill="${ink[p.ink]}" fill-rule="evenodd" transform="translate(${p.x} ${p.y}) scale(${p.scale})" d="${p.d}"/>`,
    )
    .join("");
}
