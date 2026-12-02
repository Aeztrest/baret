import { legal } from "@baret/content";
import type { JSX } from "react";
import { Legal } from "./LegalPage.js";

/** /privacy: what Baret keeps and why (legal.content.ts). */
export function Component(): JSX.Element {
  return <Legal id="privacy" page={legal.privacy} />;
}
