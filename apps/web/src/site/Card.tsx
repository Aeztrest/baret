import type { ComponentProps, CSSProperties, JSX } from "react";
import SpotlightCard from "../reactbits/SpotlightCard.js";

/** The site's card: round corners on the theme's surface, and a light that follows the pointer. */
const FACE = {
  "--spotlight-card-surface": "var(--card, var(--surface))",
  "--spotlight-card-border": "var(--rule)",
  "--spotlight-card-shadow": "none",
} as CSSProperties;

export function Card({ className = "", ...rest }: ComponentProps<"div">): JSX.Element {
  return (
    <SpotlightCard
      className={`card ${className}`}
      style={FACE}
      spotlightColor="#ff5a0f"
      intensity={0.14}
      flare={false}
      {...rest}
    />
  );
}
