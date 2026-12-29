// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { LOGO, type LogoForm } from "@baret/ui";
import { describe, expect, it } from "vitest";
import { KIT, type KitFile } from "../shared/assets.js";
import { GROUNDS, type Ground, logoFile } from "./logoFile.js";
import { PALETTE, VERDICTS } from "./palette.js";

const web = join(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(join(web, path), "utf8");

describe("the brand page's facts", () => {
  it("shows the colours the site uses", () => {
    const tokens = read("../../packages/ui/src/tokens.css");
    const value = (name: string) => tokens.match(new RegExp(`--color-${name}: (#\\w{6});`))?.[1];
    for (const { id, hex } of PALETTE) {
      if (id === "night") expect(read("src/site/site.css")).toContain(`--ground: ${hex};`);
      else expect(hex, id).toBe(value(id));
    }
    const token = { safe: "ok", caution: "warn", blocked: "bad" } as const;
    for (const { id, hex, onDark } of VERDICTS) {
      expect(hex, id).toBe(value(token[id]));
      expect(onDark, id).toBe(value(`${token[id]}-bright`));
    }
  });

  it("has a file for every form on every ground", () => {
    for (const form of Object.keys(LOGO) as LogoForm[]) {
      for (const ground of Object.keys(GROUNDS) as Ground[]) {
        for (const kind of ["svg", "png"] as const) {
          expect(KIT[logoFile(form, ground, kind)], `${form} on ${ground}`).toBeDefined();
        }
      }
    }
  });

  it("lists the files with the size they have", () => {
    const dir = join(web, "public/assets/kit");
    const real = Object.fromEntries(readdirSync(dir).map((f) => [f, statSync(join(dir, f)).size]));
    const listed = Object.fromEntries(
      (Object.keys(KIT) as KitFile[]).map((name) => [name, KIT[name].bytes]),
    );
    expect(listed).toEqual(real);
  });

  it("draws the browser icon from the same outlines", () => {
    const icon = read("public/mark.svg");
    for (const d of LOGO.mark.parts[0]?.d.match(/M[^Z]+Z/g) ?? []) expect(icon).toContain(d);
  });
});
