import { ArrowDown, ArrowRight, ArrowUpRight } from "lucide-react";
import type { JSX, ReactNode } from "react";
import { Link } from "react-router";
import { cx } from "../lib/util.js";

/** A link that looks like a button: flat, sentence case. One primary per view. */

type Variant = "primary" | "ghost" | "ghostInverse" | "ink" | "inkGhost";
type Icon = "none" | "arrow-right" | "arrow-down" | "arrow-up-right";

const FACE: Record<Variant, string> = {
  // The transparent border keeps the box in forced colours (IMPROVE F2) and
  // gives both variants the same height.
  primary:
    "border border-transparent bg-[color:var(--accent)] text-[color:var(--on-accent)] group-hover:bg-[color:var(--accent-deep)]",
  ghost:
    "border border-[color:var(--fg)] text-[color:var(--fg)] group-hover:bg-[color:var(--fg)] group-hover:text-[color:var(--ground)]",
  ghostInverse: "border border-chalk text-chalk group-hover:bg-chalk group-hover:text-ink",
  // On the orange field, the same in both themes.
  ink: "border border-ink bg-ink text-chalk group-hover:bg-graphite-card",
  inkGhost: "border border-ink text-ink group-hover:bg-ink group-hover:text-chalk",
};

type Size = "sm" | "md" | "lg";

/** The face. `sm` is the 36 px header action (IMPROVE D2). */
const SIZE: Record<Size, string> = { sm: "h-9 px-3", md: "h-11 px-4", lg: "h-12 px-6" };

/** The hit area. A small face still sits inside a 44 px target. */
const HIT: Record<Size, string> = { sm: "min-h-11 items-center", md: "", lg: "" };

const OUTER =
  "group inline-flex rounded-[12px] focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-solid focus-visible:outline-[color:var(--accent)]";

const INNER =
  "relative inline-flex items-center justify-center gap-2 rounded-[12px] text-base font-semibold transition-colors duration-150 ease-out";

function IconGlyph({ icon }: { icon: Icon }): JSX.Element | null {
  const props = { className: "size-4", strokeWidth: 2, "aria-hidden": true } as const;
  if (icon === "arrow-right") return <ArrowRight {...props} />;
  if (icon === "arrow-down") return <ArrowDown {...props} />;
  if (icon === "arrow-up-right") return <ArrowUpRight {...props} />;
  return null;
}

export function LinkButton({
  href,
  label,
  variant = "ghost",
  size = "md",
  icon = "none",
  fullOnPhone,
  newTab,
}: {
  href: string;
  label: string;
  variant?: Variant;
  size?: Size;
  icon?: Icon;
  fullOnPhone?: boolean;
  /** Opens in a new tab, so the page that links (and its in-memory state) stays open. */
  newTab?: boolean;
}): JSX.Element {
  const tab = newTab ? ({ target: "_blank", rel: "noopener noreferrer" } as const) : {};
  const outer = cx(OUTER, HIT[size], fullOnPhone && "max-md:w-full");
  const face: ReactNode = (
    <span className={cx(INNER, SIZE[size], FACE[variant], fullOnPhone && "max-md:w-full")}>
      {label}
      <IconGlyph icon={icon} />
    </span>
  );

  if (href.startsWith("http")) {
    return (
      <a href={href} rel="noreferrer" className={outer} {...tab}>
        {face}
      </a>
    );
  }
  if (href.startsWith("#")) {
    return (
      <a href={href} className={outer} {...tab}>
        {face}
      </a>
    );
  }
  return (
    <Link to={href} viewTransition className={outer} {...tab}>
      {face}
    </Link>
  );
}
