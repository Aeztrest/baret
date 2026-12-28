import { type JSX, type ReactNode, useId } from "react";

/**
 * The Baret mark as an object: the dome, the brim, and a screen where the mark has its visor
 * slit. The same three parts as `Mark` in @baret/ui, drawn with light on them. What stands in
 * the visor is HTML, so it can be text that a screen reader reads.
 */
export function Helmet({ children }: { children?: ReactNode }): JSX.Element {
  const id = useId();
  const url = (name: string) => `url(#${id}-${name})`;
  return (
    <div className="helmet">
      <svg viewBox="0 0 600 300" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id={`${id}-dome`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ff8442" />
            <stop offset="0.4" stopColor="#ff5406" />
            <stop offset="1" stopColor="#e24400" />
          </linearGradient>
          <linearGradient id={`${id}-side`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#8a2a00" stopOpacity="0.55" />
            <stop offset="0.2" stopColor="#8a2a00" stopOpacity="0" />
            <stop offset="0.8" stopColor="#8a2a00" stopOpacity="0" />
            <stop offset="1" stopColor="#8a2a00" stopOpacity="0.65" />
          </linearGradient>
          <radialGradient id={`${id}-light`} cx="0.36" cy="0.08" r="0.42">
            <stop offset="0" stopColor="#fff" stopOpacity="0.5" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`${id}-brim`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ff8f52" />
            <stop offset="0.16" stopColor="#ff5a0f" />
            <stop offset="0.7" stopColor="#e64700" />
            <stop offset="1" stopColor="#a93500" />
          </linearGradient>
        </defs>
        {/* Dome, its light and its dark sides */}
        <g>
          {["dome", "side", "light"].map((fill) => (
            <path
              key={fill}
              d="M58 256V196C58 82 158 14 300 14S542 82 542 196V256Z"
              fill={url(fill)}
            />
          ))}
        </g>
        {/* Three ribs over the crown */}
        <g fill="none" strokeLinecap="round">
          <g stroke="#b23900" strokeOpacity="0.6" strokeWidth="13">
            <path d="M300 25V98" />
            <path d="M226 35C214 52 206 74 203 98" />
            <path d="M374 35C386 52 394 74 397 98" />
          </g>
          <g stroke="#ff7a35" strokeWidth="9" transform="translate(-1.5 -1.5)">
            <path d="M300 25V98" />
            <path d="M226 35C214 52 206 74 203 98" />
            <path d="M374 35C386 52 394 74 397 98" />
          </g>
        </g>
        {/* The visor's seat */}
        <rect x="104" y="108" width="392" height="122" rx="28" fill="#b83c00" />
        <rect x="104" y="110" width="392" height="122" rx="28" fill="#ff7230" />
        <rect x="108" y="111" width="384" height="117" rx="25" fill="#0c0d0f" />
        {/* Brim: a shade on the dome above it, then the ledge itself */}
        <rect x="58" y="238" width="484" height="12" fill="#8a2a00" fillOpacity="0.35" />
        <path
          d="M30 246H570Q592 246 594 262L588 280Q584 292 566 292H34Q16 292 12 280L6 262Q8 246 30 246Z"
          fill={url("brim")}
        />
      </svg>
      <div className="visor">{children}</div>
    </div>
  );
}
