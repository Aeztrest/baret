import { CONTROLLER } from "@baret/content";
import { expect, it } from "vitest";

it("names who answers for the data: the page is not lawful without it", () => {
  for (const value of Object.values(CONTROLLER)) expect(value.trim()).not.toBe("");
});
