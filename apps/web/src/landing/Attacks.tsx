import { home } from "@baret/content";
import { T } from "@baret/web-ui/lib/type";
import type { JSX } from "react";
import ScrollStack, { ScrollStackItem } from "../reactbits/ScrollStack.js";
import { Card } from "../site/Card.js";
import { TextLink } from "../site/TextLink.js";

/**
 * What Baret stops. The first four attacks are large cards that stack up as the page scrolls;
 * the rest stand in a row under them.
 */
const copy = home.attacks;
type Attack = (typeof copy.items)[number];
const LARGE = 4;
const STACKED = { background: "var(--surface)", color: "var(--fg)" };

function Pair({ a }: { a: Attack }): JSX.Element {
  return (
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
  );
}

export function Attacks(): JSX.Element {
  return (
    <section className="band-deep attacks-band" aria-labelledby="attacks-title">
      <div className="wrap attacks-top">
        <div className="attacks-head">
          <h2 id="attacks-title" className={T.h2}>
            {copy.title}
          </h2>
          <p className={T.lead}>{copy.body}</p>
          <div className="grid justify-items-start">
            <TextLink href={copy.guide.href} label={copy.guide.label} />
            <TextLink href={copy.more.href} label={copy.more.label} />
          </div>
        </div>
        <ScrollStack
          useWindowScroll
          smoothScroll={false}
          itemDistance={72}
          itemStackDistance={18}
          stackPosition="6.5rem"
          itemScale={0.03}
          baseScale={0.9}
          dimAmount={0.12}
          holdDistance={40}
        >
          {copy.items.slice(0, LARGE).map((a) => (
            <ScrollStackItem key={a.code} itemClassName="attack attack-large" style={STACKED}>
              <h3>{a.name}</h3>
              <Pair a={a} />
              <code>{a.code}</code>
            </ScrollStackItem>
          ))}
        </ScrollStack>
      </div>
      <ul className="wrap attacks">
        {copy.items.slice(LARGE).map((a) => (
          <li key={a.code}>
            <Card className="attack">
              <h3>{a.name}</h3>
              <Pair a={a} />
              <code>{a.code}</code>
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}
