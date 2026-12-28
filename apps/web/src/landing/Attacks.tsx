import { home } from "@baret/content";
import { T } from "@baret/web-ui/lib/type";
import type { JSX } from "react";
import { Card } from "../site/Card.js";
import { TextLink } from "../site/TextLink.js";

/** What Baret stops: one card per attack, what it looks like over what it does. */
const copy = home.attacks;

export function Attacks(): JSX.Element {
  return (
    <section className="band band-deep" aria-labelledby="attacks-title">
      <div className="wrap">
        <div className="section-head">
          <h2 id="attacks-title" className={T.h2}>
            {copy.title}
          </h2>
          <p className={T.lead}>{copy.body}</p>
        </div>
        <ul className="attacks">
          {copy.items.map((a) => (
            <li key={a.code}>
              <Card className="attack">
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
              </Card>
            </li>
          ))}
        </ul>
        <TextLink href={copy.more.href} label={copy.more.label} />
      </div>
    </section>
  );
}
