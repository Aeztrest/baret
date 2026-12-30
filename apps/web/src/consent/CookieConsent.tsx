import { common } from "@baret/content";
import { type JSX, useEffect, useRef } from "react";
import { Link } from "react-router";
import { CHOICES, type Choice, choose, reopenConsent, useConsentPanel } from "./consent.js";

const copy = common.cookies;

/**
 * The cookie question, at the foot of the first page a visitor opens. The page stays usable
 * behind it, and the three answers look alike: a louder "accept" would not be a free choice.
 */
export function CookieConsent(): JSX.Element | null {
  const panel = useConsentPanel();
  const box = useRef<HTMLElement>(null);
  const opener = useRef<Element | null>(null);

  // Only when asked for: on a first visit the question must not take the focus.
  useEffect(() => {
    if (panel !== "reopened") return;
    opener.current = document.activeElement;
    box.current?.focus();
  }, [panel]);

  if (panel === "closed") return null;

  const answer = (choice: Choice) => {
    choose(choice);
    if (opener.current instanceof HTMLElement) opener.current.focus();
    opener.current = null;
  };

  return (
    <section ref={box} tabIndex={-1} aria-labelledby="cookie-title" className="consent">
      <div className="consent-text">
        <h2 id="cookie-title" className="font-sans text-base font-semibold tracking-normal">
          {copy.title}
        </h2>
        <p className="mt-1 text-sm text-[color:var(--fg-muted)]">
          {copy.body}{" "}
          <Link to={copy.more.href} className="underline underline-offset-4">
            {copy.more.label}
          </Link>
        </p>
      </div>
      <div className="consent-actions">
        {CHOICES.map((choice) => (
          <button key={choice} type="button" className="btn" onClick={() => answer(choice)}>
            {copy.choices[choice]}
          </button>
        ))}
      </div>
    </section>
  );
}

export function CookieSettings({ className }: { className: string }): JSX.Element {
  return (
    <button type="button" onClick={reopenConsent} className={`cursor-pointer ${className}`}>
      {copy.settings}
    </button>
  );
}
