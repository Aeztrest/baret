import { type JSX, useEffect, useRef, useState } from "react";
import CountUp from "../reactbits/CountUp.js";

/**
 * A number that counts up when it scrolls into view. The page is served with the real number,
 * and a number already in sight when the page starts is left alone.
 */
export function Count({ to }: { to: number }): JSX.Element {
  const box = useRef<HTMLSpanElement>(null);
  const [below, setBelow] = useState(false);
  useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const top = box.current?.getBoundingClientRect().top ?? 0;
    setBelow(!still && top > window.innerHeight);
  }, []);
  return (
    <span ref={box}>
      {below ? (
        <>
          <span aria-hidden="true">
            <CountUp to={to} duration={1.2} />
          </span>
          <span className="sr-only">{to}</span>
        </>
      ) : (
        to
      )}
    </span>
  );
}
