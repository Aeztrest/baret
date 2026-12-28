import { home } from "@baret/content";
import { fill } from "@baret/web-ui/lib/util";
import { type JSX, useState } from "react";
import SloshGauge from "../reactbits/SloshGauge.js";

/**
 * A day under a limit, to try: every press is a payment that fills the tank, and when the day
 * is full the contract refuses the next. An example with the demo wallet's numbers; no request
 * leaves the page.
 */
const copy = home.limits.demo;
const CAP = 2;
const PAYMENT = 0.5;
const FITS = CAP / PAYMENT;

export function LimitTank(): JSX.Element {
  // The day is half gone when the visitor arrives, so the tank shows what it is.
  const [tries, setTries] = useState(FITS / 2);
  const paid = Math.min(tries, FITS);
  const refused = tries - paid;
  const total = fill(copy.total, { spent: (paid * PAYMENT).toFixed(2), cap: CAP.toFixed(2) });
  return (
    <div className="tank">
      {/* The text beside it says the numbers. A full day stops short of the rim, so it still
          reads as a tank. */}
      <div aria-hidden="true">
        <SloshGauge
          value={(paid / FITS) * 86}
          interactive={false}
          showValue={false}
          liquidColor="#ff5a0f"
          glassColor="#26282d"
          width={220}
          height={280}
          radius={28}
          ticks={0}
          splash={1.4}
        />
      </div>
      <div className="tank-side">
        <p className="tank-now" data-refused={refused > 0 || undefined} aria-live="polite">
          <strong>{refused > 0 ? copy.refused : copy.paid}</strong>
          <span>{total}</span>
        </p>
        <ol className="tank-log" aria-hidden="true">
          {Array.from({ length: Math.min(tries, FITS + 2) }, (_, i) => i).map((i) => (
            <li key={i} data-refused={i >= FITS || undefined}>
              {PAYMENT.toFixed(2)}
            </li>
          ))}
        </ol>
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={() => setTries(tries + 1)}>
            {fill(copy.pay, { amount: PAYMENT.toFixed(2) })}
          </button>
          <button type="button" className="btn" onClick={() => setTries(0)}>
            {copy.again}
          </button>
        </div>
        <p className="tank-note">{copy.note}</p>
      </div>
    </div>
  );
}
