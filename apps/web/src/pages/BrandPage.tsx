import { brand } from "@baret/content";
import { CopyButton } from "@baret/web-ui/components/CopyButton";
import { T } from "@baret/web-ui/lib/type";
import { fill } from "@baret/web-ui/lib/util";
import { Download, X } from "lucide-react";
import { type JSX, type ReactNode, useRef } from "react";
import { Colours } from "../brand/Colours.js";
import { LogoSvg, MarkOnGrid, Room, WRONG } from "../brand/Drawings.js";
import { LogoPicker } from "../brand/LogoPicker.js";
import { NewTabLink } from "../components/NewTabLink.js";
import { useCurrentStop, useProvideStops } from "../layouts/barStops.js";
import { KIT, SHARE_CARD } from "../shared/assets.js";
import { ClosingBand } from "../shared/ClosingBand.js";
import { PageHero } from "../shared/PageHero.js";

/**
 * /brand: the logo, the colours, the type, pictures to post and words to copy, each with its
 * file. The rules are docs/BRAND.md; the files come from scripts/brand.mjs.
 */
const SECTIONS = Object.entries(brand.stops).map(([id, title]) => ({ id, title }));

const ZIP = KIT["baret-brand-kit.zip"];

const FACES = [
  { id: "archivo", name: "Archivo", href: "https://fonts.google.com/specimen/Archivo" },
  {
    id: "instrument",
    name: "Instrument Sans",
    href: "https://fonts.google.com/specimen/Instrument+Sans",
  },
  {
    id: "jetbrains",
    name: "JetBrains Mono",
    href: "https://fonts.google.com/specimen/JetBrains+Mono",
  },
  {
    id: "stencil",
    name: "Big Shoulders Stencil",
    href: "https://fonts.google.com/specimen/Big+Shoulders+Stencil",
  },
] as const;

const PICTURES = [
  { id: "x", src: KIT["baret-x-banner.png"].src, width: 1500, height: 500 },
  { id: "avatar", src: KIT["baret-avatar.png"].src, width: 1024, height: 1024 },
  { id: "share", src: SHARE_CARD.src, width: 1200, height: 630 },
  { id: "linkedin", src: KIT["baret-linkedin-cover.png"].src, width: 2256, height: 382 },
] as const;

function Part({
  id,
  title,
  body,
  children,
}: {
  id: string;
  title: string;
  body?: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="wrap brand-part">
      <h2 id={`${id}-title`} className={T.h2}>
        {title}
      </h2>
      {body ? <p className={`${T.lead} mt-4 max-w-[52ch]`}>{body}</p> : null}
      <div className="mt-8 md:mt-10">{children}</div>
    </section>
  );
}

function Pictures(): JSX.Element {
  const { items, alt, film, download } = brand.pictures;
  return (
    <>
      <ul className="posts">
        {PICTURES.map((p) => (
          <li key={p.id} data-picture={p.id}>
            <img src={p.src} width={p.width} height={p.height} alt={alt[p.id]} loading="lazy" />
            <div>
              <p>
                <strong>{items[p.id].name}</strong>
                <span>{items[p.id].body}</span>
              </p>
              <a
                className="btn"
                href={p.src}
                download
                aria-label={fill(download, { name: items[p.id].name })}
              >
                <Download aria-hidden="true" className="size-4" />
                PNG
              </a>
            </div>
          </li>
        ))}
      </ul>
      <div className="film">
        <video
          controls
          muted
          loop
          playsInline
          preload="none"
          width={1920}
          height={1080}
          poster={KIT["baret-board.jpg"].src}
          src={KIT["baret-board.mp4"].src}
          aria-label={film.label}
        />
        <div>
          <h3 className={T.h3Large}>{film.name}</h3>
          <p className={`${T.body} mt-2`}>{film.body}</p>
          <div className="actions mt-6">
            <a className="btn" href={KIT["baret-board.mp4"].src} download>
              {film.mp4}
            </a>
            <a className="btn" href={KIT["baret-board.gif"].src} download>
              {film.gif}
            </a>
          </div>
        </div>
      </div>
    </>
  );
}

export function Component(): JSX.Element {
  const current = useCurrentStop(SECTIONS);
  const row = useRef<HTMLElement>(null);
  useProvideStops(SECTIONS, brand.nav, current, row);
  const { logo, drawing, colours, type, pictures, words, rules, end } = brand;
  return (
    <>
      <PageHero
        title={brand.title}
        body={brand.body}
        actions={
          <>
            <a className="btn btn-primary" href={ZIP.src} download>
              <Download aria-hidden="true" className="size-4" />
              {brand.download}
            </a>
            <p className="flex items-center text-sm text-[color:var(--fg-muted)]">
              {fill(brand.zip, { size: (ZIP.bytes / 1e6).toFixed(1) })}
            </p>
          </>
        }
        picture={<LogoSvg form="stacked" className="brand-hero" />}
        below={
          <nav ref={row} aria-label={brand.nav} className="brand-nav">
            <ul>
              {SECTIONS.map((s) => (
                <li key={s.id}>
                  <a href={`#${s.id}`}>{s.title}</a>
                </li>
              ))}
            </ul>
          </nav>
        }
      />

      <Part id="logo" title={logo.title} body={logo.body}>
        <LogoPicker />
        <p className={`${T.small} mt-4`}>{logo.note}</p>
        <div className="split drawing">
          <div>
            <h3 className={T.h2}>{drawing.title}</h3>
            <p className={`${T.lead} mt-5 max-w-[44ch]`}>{drawing.body}</p>
          </div>
          <MarkOnGrid />
        </div>
        <div className="limits">
          <figure>
            <div>
              <Room />
            </div>
            <figcaption>
              <strong>{drawing.space.title}</strong>
              <span>{drawing.space.body}</span>
            </figcaption>
          </figure>
          <figure>
            <div role="img" aria-label={drawing.small.alt} className="smallest">
              <LogoSvg form="mark" style={{ width: 16 }} />
              <LogoSvg form="horizontal" style={{ width: 88 }} />
            </div>
            <figcaption>
              <strong>{drawing.small.title}</strong>
              <span>{drawing.small.body}</span>
            </figcaption>
          </figure>
        </div>
      </Part>

      <Part id="colours" title={colours.title} body={colours.body}>
        <Colours />
      </Part>

      <Part id="type" title={type.title} body={type.body}>
        <ul className="faces">
          {FACES.map((face) => (
            <li key={face.id} data-face={face.id}>
              <div>
                <h3 className="font-semibold">{face.name}</h3>
                <p>{type.faces[face.id].use}</p>
                <NewTabLink href={face.href} className="text-link">
                  {fill(type.get, { name: face.name })}
                </NewTabLink>
              </div>
              <p className="face-sample">{type.faces[face.id].sample}</p>
            </li>
          ))}
        </ul>
      </Part>

      <Part id="pictures" title={pictures.title}>
        <Pictures />
      </Part>

      <Part id="words" title={words.title}>
        <ul className="words">
          {words.items.map((item) => (
            <li key={item.name}>
              <h3>{item.name}</h3>
              <p>{item.text}</p>
              <CopyButton text={item.text} label={words.copy} done={words.copied} />
            </li>
          ))}
        </ul>
        <div className="mt-8 grid gap-4 md:grid-cols-2 md:gap-12">
          <p className={T.body}>{words.name}</p>
          <p className={T.body}>{words.promise}</p>
        </div>
      </Part>

      <Part id="rules" title={rules.title}>
        <ul className="wrong">
          {(Object.keys(WRONG) as (keyof typeof WRONG)[]).map((id) => (
            <li key={id}>
              <div data-wrong={id}>{WRONG[id]}</div>
              <p>
                <X aria-hidden="true" className="size-4" strokeWidth={2.5} />
                {rules.items[id]}
              </p>
            </li>
          ))}
        </ul>
        <p className={`${T.body} mt-8 max-w-[62ch]`}>{rules.closing}</p>
      </Part>

      <ClosingBand
        id="more"
        title={end.title}
        body={end.body}
        primary={end.primary}
        secondary={end.secondary}
      />
    </>
  );
}
