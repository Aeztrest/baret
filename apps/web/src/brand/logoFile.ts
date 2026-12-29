import type { LogoForm } from "@baret/ui";
import type { KitFile } from "../shared/assets.js";

/** Where a logo will stand: the page asks for the ground and picks the file for it. */
export const GROUNDS = {
  light: { fill: "#e6e6e1", tone: "color" },
  dark: { fill: "#0c0d0f", tone: "color-dark" },
  orange: { fill: "#ff4f00", tone: "ink" },
  print: { fill: "#f8f8f5", tone: "ink" },
  knockout: { fill: "#121316", tone: "light" },
} as const;
export type Ground = keyof typeof GROUNDS;

/** The mark alone is the same orange on both grounds; the word alone has no orange in it. */
export function logoFile(form: LogoForm, ground: Ground, kind: "svg" | "png"): KitFile {
  let tone: string = GROUNDS[ground].tone;
  if (form === "mark" && tone === "color-dark") tone = "color";
  if (form === "word") tone = { color: "ink", "color-dark": "light" }[tone] ?? tone;
  return `baret-${form}-${tone}.${kind}` as KitFile;
}
