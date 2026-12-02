import { type LegalSection, legal } from "@baret/content";
import { Section, titleIdOf } from "@baret/web-ui/components/Section";
import { T } from "@baret/web-ui/lib/type";
import type { JSX } from "react";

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
    <Section id={id}>
      <article className="max-w-[68ch]">
        <h1 id={titleIdOf(id)} className={`${T.h2} text-[color:var(--fg)]`}>
          {page.title}
        </h1>
        <p className={`${T.small} mt-4`}>{page.updated}</p>
        <p className={`${T.small} mt-2`}>{legal.draft}</p>
        <p className={`${T.lead} mt-8`}>{page.intro}</p>
        {page.sections.map((s) => (
          <section key={s.title} className="mt-10">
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
    </Section>
  );
}
