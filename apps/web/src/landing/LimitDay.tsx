import { home } from "@baret/content";
import { fill } from "@baret/web-ui/lib/util";
import type { JSX } from "react";

/** One day under a limit: payments fill the day until the contract refuses the next. */
const copy = home.limits.demo;
const CAP = 2;
const PAYMENT = 0.5;
const TRIES = 6;

export function LimitDay(): JSX.Element {
  const fits = CAP / PAYMENT;
  const amount = fill(copy.amount, { amount: PAYMENT.toFixed(2) });
  return (
    <figure className="day">
      <figcaption>
        <strong>{copy.title}</strong>
        <span>{fill(copy.total, { spent: CAP.toFixed(2), cap: CAP.toFixed(2) })}</span>
      </figcaption>
      <ol>
        {Array.from({ length: TRIES }, (_, i) => i).map((i) => (
          <li key={i} data-paid={i < fits || undefined}>
            <span className="day-amount">{amount}</span>
            <span>{i < fits ? copy.paid : copy.refused}</span>
          </li>
        ))}
      </ol>
      <p>{copy.note}</p>
    </figure>
  );
}
