import { expect, it } from "vitest";
import { loadConfig } from "./config.js";

/** Baret's own demo checks must never count as threat data (TP.12), even with nothing set. */
it("knows Baret's own sites unless told otherwise", () => {
  expect(loadConfig({}).ownOrigins).toEqual(["https://usebaret.com", "https://app.usebaret.com"]);
  expect(
    loadConfig({ BARET_OWN_ORIGINS: "https://a.example, https://b.example" }).ownOrigins,
  ).toEqual(["https://a.example", "https://b.example"]);
});
