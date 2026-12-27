/**
 * The type scale (docs/architecture/frontend.md, "Design"). Archivo for headings, Instrument
 * Sans for text, JetBrains Mono for data only: addresses, amounts, codes and samples. Sentence
 * case everywhere; the stencil face belongs to the wordmark.
 *
 * Never pass a `T.*` string through `cn()`. tailwind-merge treats the custom
 * sizes as colours and deletes them. Concatenate with template literals, and
 * inside a shadcn component put display text in a child `<span>`.
 */
const HEAD = "font-display font-semibold text-balance";

export const T = {
  /** The landing's title. 40 to 68 px. */
  h1: `${HEAD} text-[clamp(2.5rem,1.6rem+3.6vw,4.25rem)] leading-[1] tracking-[-0.035em]`,
  /** An inner page's title. 36 to 56 px. */
  h1Page: `${HEAD} text-[clamp(2.25rem,1.6rem+2.6vw,3.5rem)] leading-[1.02] tracking-[-0.03em]`,
  /** Section titles. 28 to 42 px. */
  h2: `${HEAD} text-[clamp(1.75rem,1.3rem+1.8vw,2.625rem)] leading-[1.08] tracking-[-0.025em]`,
  /** Card and row titles. 20 px. */
  h3: `${HEAD} text-xl leading-[1.25] tracking-[-0.015em]`,
  h3Large: `${HEAD} text-2xl leading-[1.2] tracking-[-0.02em]`,
  /** A short line that carries a section. */
  statement: `${HEAD} text-2xl leading-[1.2] tracking-[-0.02em]`,
  /** Section intros. 18 px. */
  lead: "text-pretty text-lg leading-[1.5] text-[color:var(--fg-muted)]",
  /** Running text. 16 px. */
  body: "text-pretty text-base leading-[1.55] text-[color:var(--fg-muted)]",
  /** Notes and notices. 14 px. */
  small: "text-pretty text-sm leading-normal text-[color:var(--fg-muted)]",
  /** Field and column labels. 13 px. */
  label: "text-label font-medium text-[color:var(--fg-muted)]",
  /** Stat values. */
  stat: `${HEAD} text-5xl leading-none tracking-[-0.03em] tabular-nums`,
  /** Any number in running text or a label. Pair it with `data-numeric`. */
  num: "tabular-nums",
} as const;
