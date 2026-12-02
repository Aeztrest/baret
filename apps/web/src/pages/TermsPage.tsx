import { legal } from "@baret/content";
import type { JSX } from "react";
import { Legal } from "./LegalPage.js";

/** /terms: the terms for the API, keys and site (legal.content.ts). */
export function Component(): JSX.Element {
  return <Legal id="terms" page={legal.terms} />;
}
