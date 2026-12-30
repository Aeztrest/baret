import { CONTROLLER, legal } from "@baret/content";
import type { JSX } from "react";
import { Legal } from "./LegalPage.js";

const { kvkk, privacy } = legal;
const { controller } = kvkk;

/** /kvkk: the notice Turkish law asks for, in Turkish (legal.content.ts). */
export function Component(): JSX.Element {
  const who = {
    title: controller.title,
    body: [
      `${controller.name}: ${CONTROLLER.name}`,
      `${controller.address}: ${CONTROLLER.address}`,
      `${controller.email}: ${CONTROLLER.email}`,
    ],
  };
  return (
    <Legal
      id="kvkk"
      lang="tr"
      page={{ ...kvkk, sections: [who, ...kvkk.sections] }}
      other={{ text: kvkk.english, label: privacy.title, href: "/privacy" }}
    />
  );
}
