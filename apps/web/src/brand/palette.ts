/**
 * The colour values shown on /brand. brand.test.ts holds them to packages/ui/src/tokens.css and
 * src/site/site.css, where the site takes them from. `on` is the ink that reads on the colour.
 */
const INK = "#121316";
const PALE = "#edede8";

export const PALETTE = [
  { id: "orange", hex: "#ff4f00", on: INK },
  { id: "concrete", hex: "#e6e6e1", on: INK },
  { id: "chalk", hex: "#f8f8f5", on: INK },
  { id: "ink", hex: "#121316", on: PALE },
  { id: "night", hex: "#0c0d0f", on: PALE },
] as const;

export const VERDICTS = [
  { id: "safe", hex: "#0f8a5f", onDark: "#34c48c" },
  { id: "caution", hex: "#c27400", onDark: "#f0a030" },
  { id: "blocked", hex: "#d3210a", onDark: "#ff5a3d" },
] as const;
