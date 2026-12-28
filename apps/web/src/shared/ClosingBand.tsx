import { LinkButton } from "@baret/web-ui/components/LinkButton";
import { titleIdOf } from "@baret/web-ui/components/Section";
import { T } from "@baret/web-ui/lib/type";
import type { JSX } from "react";
import { HexField } from "../site/HexField.js";

type Action = { readonly label: string; readonly href: string };

/** A page's last block: one line, one sentence, one primary action, on the opening's ground. */
export function ClosingBand({
  id = "start",
  title,
  body,
  primary,
  secondary,
}: {
  id?: string;
  title: string;
  body: string;
  primary: Action;
  secondary: Action;
}): JSX.Element {
  return (
    <section id={id} aria-labelledby={titleIdOf(id)} className="night closing">
      <HexField />
      <div className="wrap">
        <h2 id={titleIdOf(id)} className={T.h2}>
          {title}
        </h2>
        <p className={T.lead}>{body}</p>
        <div className="actions">
          <LinkButton href={primary.href} label={primary.label} variant="primary" size="lg" />
          <LinkButton
            href={secondary.href}
            label={secondary.label}
            variant="ghostInverse"
            size="lg"
          />
        </div>
      </div>
    </section>
  );
}
