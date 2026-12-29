import { type LegalSection, legal } from "@baret/content";
import { T } from "@baret/web-ui/lib/type";
import type { JSX } from "react";
import { PageHero } from "../shared/PageHero.js";

/** /privacy and /terms: one plain reading column, every word from legal.content.ts. */
export function Legal({
  id,
  page,
}: {
  id: string;
  page: {
    title: string;
    updated: string;
    intro: string;
    sections: readonly LegalSection[];
  };
}): JSX.Element {
  return (
    <>
      <PageHero
        id={id}
        title={page.title}
        body={page.intro}
        after={
          <p className={T.small}>
            {page.updated}
            <br />
            {legal.draft}
          </p>
        }
      />
      <article className="wrap legal">
        {page.sections.map((s) => (
          <section key={s.title}>
            <h2 className={`${T.h3} text-[color:var(--fg)]`}>{s.title}</h2>
            {s.body.map((p) => (
              <p key={p} className={`${T.body} mt-3`}>
                {p}
              </p>
            ))}
          </section>
        ))}
        <p className={`${T.body} mt-12`}>
          <a
            href={legal.contact.href}
            target="_blank"
            rel="noopener noreferrer"
            className="underline text-[color:var(--fg)]"
          >
            {legal.contact.label}
          </a>
        </p>
      </article>
    </>
  );
}
