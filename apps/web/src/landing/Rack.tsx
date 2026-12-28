import { home } from "@baret/content";
import { T } from "@baret/web-ui/lib/type";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { type JSX, useRef } from "react";
import { TextLink } from "../site/TextLink.js";

/** What Baret stops: one slip per attack, hanging from the brim in a row that scrolls sideways. */
const copy = home.attacks;

export function Rack(): JSX.Element {
  const row = useRef<HTMLDivElement>(null);
  const move = (direction: 1 | -1) =>
    row.current?.scrollBy({ left: direction * row.current.clientWidth * 0.6 });
  return (
    <section className="stops" aria-labelledby="attacks-title">
      <div className="wrap stops-head">
        <div>
          <h2 id="attacks-title" className={T.h2}>
            {copy.title}
          </h2>
          <p className={`${T.lead} mt-4 max-w-[52ch]`}>{copy.body}</p>
        </div>
        {/* A finger and the arrow keys scroll the row itself. */}
        <div className="stops-move">
          <button type="button" aria-label={copy.back} onClick={() => move(-1)}>
            <ArrowLeft aria-hidden="true" className="size-5" />
          </button>
          <button type="button" aria-label={copy.forward} onClick={() => move(1)}>
            <ArrowRight aria-hidden="true" className="size-5" />
          </button>
        </div>
      </div>
      <div className="rack">
        <div className="rack-brim" aria-hidden="true" />
        <section
          ref={row}
          className="rack-row"
          aria-labelledby="attacks-title"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region needs a tab stop
          tabIndex={0}
        >
          <ul>
            {copy.items.map((a) => (
              <li key={a.code} className="slip-paper">
                <h3>{a.name}</h3>
                <dl>
                  <div>
                    <dt>{copy.looks}</dt>
                    <dd>{a.looks}</dd>
                  </div>
                  <div data-does="">
                    <dt>{copy.does}</dt>
                    <dd>{a.does}</dd>
                  </div>
                </dl>
                <code>{a.code}</code>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <div className="wrap">
        <TextLink href={copy.more.href} label={copy.more.label} />
      </div>
    </section>
  );
}
