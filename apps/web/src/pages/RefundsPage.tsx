import { legal } from "@baret/content";
import type { JSX } from "react";
import { Legal } from "./LegalPage.js";

/** /refunds: when a paid plan's money goes back (legal.content.ts). */
export function Component(): JSX.Element {
  return <Legal id="refunds" page={legal.refunds} />;
}
