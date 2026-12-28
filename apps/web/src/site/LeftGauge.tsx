import type { JSX } from "react";
import SloshGauge from "../reactbits/SloshGauge.js";

/** What is left of a limit, as a tank. The numbers stand beside it as text. */
export function LeftGauge({
  left,
  of,
  label,
}: {
  left: number | bigint;
  of: number | bigint;
  label: string;
}): JSX.Element | null {
  const all = Number(of);
  if (all <= 0) return null;
  return (
    <SloshGauge
      value={Math.max(0, Math.min(100, (Number(left) / all) * 100))}
      interactive={false}
      ariaLabel={label}
      liquidColor="#ff5a0f"
      glassColor="#1a1b1f"
      width={150}
      height={200}
      radius={22}
      ticks={4}
    />
  );
}
