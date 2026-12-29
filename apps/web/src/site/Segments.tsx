import type { JSX } from "react";
import RubberSegment from "../reactbits/RubberSegment.js";

/** One choice out of a few, side by side, in the theme's colours. Scrolls sideways if it must. */
export function Segments<V extends string>({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: readonly { readonly value: V; readonly label: string }[];
  value: V;
  onChange: (value: V) => void;
}): JSX.Element {
  return (
    <div className="segments">
      <RubberSegment
        aria-label={label}
        items={[...items]}
        value={value}
        onChange={(next) => onChange(next as V)}
        size="lg"
        equalSlots={false}
        draggable={false}
        trackColor="var(--segment, var(--ground-deep))"
        thumbColor="var(--fg)"
        textColor="var(--fg)"
        activeTextColor="var(--ground)"
      />
    </div>
  );
}
