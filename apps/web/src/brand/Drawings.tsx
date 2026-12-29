import { brand } from "@baret/content";
import { LOGO, type LogoForm, logoPaths } from "@baret/ui";
import type { CSSProperties, JSX } from "react";

const ORANGE = "#ff4f00";
const THEME = { mark: ORANGE, word: "var(--fg)" };

/** The logo drawn in the page, in any two inks. `margin` widens the frame, in logo units. */
export function LogoSvg({
  form,
  ink = THEME,
  className,
  style,
}: {
  form: LogoForm;
  ink?: { mark: string; word: string };
  className?: string;
  style?: CSSProperties;
}): JSX.Element {
  const { width, height } = LOGO[form];
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      className={className}
      style={style}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: our own outlines, no input
      dangerouslySetInnerHTML={{ __html: logoPaths(form, ink) }}
    />
  );
}

/** The mark on the grid it is drawn on: one square is one unit of 64. */
export function MarkOnGrid(): JSX.Element {
  return (
    <svg viewBox="-1 8 66 47" aria-hidden="true" className="mark-grid">
      <defs>
        <pattern id="unit" width="1" height="1" patternUnits="userSpaceOnUse">
          <path d="M1 0H0V1" fill="none" stroke="currentColor" strokeWidth="0.04" />
        </pattern>
      </defs>
      <g
        // biome-ignore lint/security/noDangerouslySetInnerHtml: our own outlines, no input
        dangerouslySetInnerHTML={{ __html: logoPaths("mark", THEME) }}
        transform="translate(3 14)"
      />
      <path d="M-1 8h66v47H-1Z" fill="url(#unit)" />
      {/* The line of sight through the slit. */}
      <path d="M-1 29H65" stroke="currentColor" strokeWidth="0.25" strokeDasharray="1 0.75" />
    </svg>
  );
}

/** Half the logo's height on every side. */
export function Room(): JSX.Element {
  const { width, height } = LOGO.horizontal;
  const room = height / 2;
  return (
    <svg
      viewBox={`${-room - 1} ${-room - 1} ${width + 2 * room + 2} ${height + 2 * room + 2}`}
      role="img"
      aria-label={brand.drawing.space.alt}
    >
      <path
        d={`M${-room} ${-room}H${width + room}V${height + room}H${-room}ZM0 0H${width}V${height}H0Z`}
        fill={ORANGE}
        fillOpacity="0.14"
        fillRule="evenodd"
      />
      <path
        d={`M${-room} ${-room}H${width + room}V${height + room}H${-room}Z`}
        fill="none"
        stroke={ORANGE}
        strokeWidth="0.6"
      />
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: our own outlines, no input */}
      <g dangerouslySetInnerHTML={{ __html: logoPaths("horizontal", THEME) }} />
    </svg>
  );
}

/** What not to do, drawn rather than told. */
export const WRONG: Readonly<Record<keyof typeof brand.rules.items, JSX.Element>> = {
  stretch: <LogoSvg form="horizontal" style={{ transform: "rotate(-7deg) scale(0.82, 1.7)" }} />,
  recolour: <LogoSvg form="horizontal" ink={{ mark: "#836ef9", word: "#0b7a8c" }} />,
  busy: <LogoSvg form="horizontal" ink={{ mark: ORANGE, word: "#c27400" }} />,
  redraw: (
    <svg viewBox="0 0 58 40" aria-hidden="true" fill="none" stroke={ORANGE} strokeWidth="2.5">
      <path d="M10 30C8 12 20 4 30 4s20 9 18 26Z" />
      <path d="M22 6v14M30 4v16M38 6v14" />
      <path d="M3 31q26 9 52 0" strokeLinecap="round" />
    </svg>
  ),
};
