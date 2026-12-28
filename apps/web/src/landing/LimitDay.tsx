import { home } from "@baret/content";
import { fill } from "@baret/web-ui/lib/util";
import type { JSX } from "react";

/** One day under a limit: payments fill the day until the contract refuses the next. */
const copy = home.limits.demo;
const CAP = 2;
const PAYMENT = 0.5;
const TRIES = 6;
const FITS = CAP / PAYMENT;

function Coins({ count, label }: { count: number; label: string }): JSX.Element {
  return (
    <ol>
      {Array.from({ length: count }, (_, i) => i).map((i) => (
        <li key={i}>
          <strong>{PAYMENT.toFixed(2)}</strong>
          <span>{label}</span>
        </li>
      ))}
    </ol>
  );
}

export function LimitDay(): JSX.Element {
  return (
    <figure className="day">
      <figcaption>{copy.note}</figcaption>
      <div className="day-row">
        <div className="day-box">
          <p>
            <strong>{copy.title}</strong>
            <span>{fill(copy.total, { spent: CAP.toFixed(2), cap: CAP.toFixed(2) })}</span>
          </p>
          <Coins count={FITS} label={copy.paid} />
        </div>
        <div className="day-out">
          <p>{copy.refused}</p>
          <Coins count={TRIES - FITS} label={copy.notPaid} />
        </div>
      </div>
    </figure>
  );
}
