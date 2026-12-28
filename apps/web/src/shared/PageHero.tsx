import { titleIdOf } from "@baret/web-ui/components/Section";
import { T } from "@baret/web-ui/lib/type";
import type { JSX, ReactNode } from "react";
import { HexField } from "../site/HexField.js";

/**
 * The opening of an inner page: title, one paragraph, actions; an optional panel beside them
 * from 1024 px, and an optional full-width row under both.
 */
export function PageHero({
  id = "hero",
  title,
  body,
  actions,
  after,
  picture,
  below,
}: {
  id?: string;
  title: string;
  body?: string;
  /** The action row: one primary LinkButton at most. */
  actions?: ReactNode;
  /** Small print or a panel under the actions. */
  after?: ReactNode;
  picture?: ReactNode;
  below?: ReactNode;
}): JSX.Element {
  return (
    <section id={id} aria-labelledby={titleIdOf(id)} className="night page-top">
      <HexField clear="start" />
      <div className="wrap page-hero">
        <div className={picture ? "split" : undefined}>
          <div>
            <h1 id={titleIdOf(id)} className={T.h1Page}>
              {title}
            </h1>
            {body ? <p className={`${T.lead} mt-5 max-w-[56ch]`}>{body}</p> : null}
            {actions ? <div className="actions mt-8">{actions}</div> : null}
            {after ? <div className="mt-6">{after}</div> : null}
          </div>
          {picture ? <div>{picture}</div> : null}
        </div>
        {below ? <div className="mt-12">{below}</div> : null}
      </div>
    </section>
  );
}
