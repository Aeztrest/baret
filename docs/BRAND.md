# Brand

Status: **live** — written 2026-12-29 with the `/brand` page (#221)
Last verified: 2026-12-29

Owns the logo, the colour roles, the faces, how the name is written and the files other people download. How the site is laid out and moves is `docs/architecture/frontend.md` §3a. The public version of this document is `/brand` (`apps/web/src/pages/BrandPage.tsx`, copy in `packages/content/src/web/brand.content.ts`).

The legacy `BRAND.md` of Baret-Metropolis is not in this repository and was not found elsewhere. Code comments that cite "BRAND section NN" mean that document. This one was written again from the code and from the older brand document in the legacy `Baret-Stellar` repo (clear space and the smallest logo size come from there).

## 1. Name

- **Baret** in running text, one capital. **BARET** is the logo only. Packages and addresses are lowercase: `@baret/guard`, `usebaret.com`.
- Baret is Turkish for a hard hat: you put it on before you walk onto the site.

## 2. Logo

The outlines are written once, in `packages/ui/src/brand/geometry.ts`. The `Mark` component, the brand page and the downloadable files read them. `apps/web/public/mark.svg` (the browser icon) holds a copy, and a test compares the two.

- **Mark:** a dome, a slit cut through it, and a brim with chamfered ends, on a 64 unit grid. The slit is the product: it looks before you sign. It is a hole, so the ground shows through.
- **Word:** BARET in Big Shoulders Stencil Display 900, +4% tracking, as outlines, so a file needs no font.
- **Forms:** horizontal (first choice), stacked, mark, word. In the horizontal form the mark is as tall as the capitals.
- **Room:** half the logo's height on every side.
- **Smallest:** mark 16 px wide, horizontal logo 88 px wide.

| Ground | File |
|---|---|
| Light | `color`: orange mark, ink word |
| Dark | `color-dark`: orange mark, chalk word |
| Orange, or one-colour print | `ink` |
| One colour on dark | `light` |

Do not stretch or tilt it, recolour it, put it on a colour it does not stand out from, or draw another hat.

## 3. Colour

Values live in `packages/ui/src/tokens.css` (night: `apps/web/src/site/site.css`). `apps/web/src/brand/brand.test.ts` holds the page to them.

| Role | Light | On dark |
|---|---|---|
| Orange: Baret, the primary action, one full field a page at most | `#ff4f00` | `#ff5a0f` in the interface; the logo keeps `#ff4f00` |
| Concrete: the page | `#e6e6e1` | |
| Chalk: cards | `#f8f8f5` | |
| Ink: words | `#121316` | |
| Night: a page's opening and end | `#0c0d0f` | |
| Safe | `#0f8a5f` | `#34c48c` |
| Caution | `#c27400` | `#f0a030` |
| Blocked | `#d3210a` | `#ff5a3d` |

Green, amber and red are verdicts and nothing else, always with the word beside them. In print, orange is Pantone Orange 021 C: close to the hex value, not equal. No printed proof has been checked yet.

## 4. Type

Archivo 600 (width 110) for headings, Instrument Sans for text, JetBrains Mono for data, Big Shoulders Stencil Display 900 for the word in the logo only. All four are under the SIL Open Font License.

## 5. Words

- The line: "Check it first. Then sign."
- Say what was checked. Never promise safety, never write "audited", and name what is on staging or testnet.
- The mechanical rules are enforced by `packages/content/scripts/lint-copy.mjs`; the rest are in `packages/content/README.md`.

## 6. Pictures

The board (who the agent pays) and the hex field are the brand's pictures. No stock pictures, no generated pictures, no mascot. The pictures in `apps/web/public/assets/brand` and `apps/web/public/assets/social` are generated, and several show a hat that is not our mark: do not publish them (TASKS.md TF.12).

The README and the npm page of `@baret/guard` use two pictures from `docs/assets`: one payment that Baret blocks, and how the check works. They are drawn in code (`apps/web/scripts/readme.html`, photographed by `readme.mjs`), with the real logo and the colours above. Keep them free of claims that can go out of date.

## 7. Files

`apps/web/public/assets/kit`: 13 logo files as SVG and as PNG without a background, the profile picture, an X header, a LinkedIn cover, the board as MP4 and GIF, and one zip of it all. The share card is `apps/web/public/og.png` (`apps/web/scripts/og.mjs`).

`apps/web/scripts/brand.mjs` writes them and `apps/web/src/brand/kit.json`, their list with sizes. It is run by hand; `--film <url>` also records the board from a served build. A test fails when a file and the list differ.

The MIT licence covers the code. The brand stays Baret's (ADR-0012): the files may be used to write about Baret or link to it, not as someone's own logo or to suggest an endorsement.
