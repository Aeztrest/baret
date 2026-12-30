import { common } from "@baret/content";
import { Mark } from "@baret/ui";
import type { JSX } from "react";
import { Link } from "react-router";
import { CookieSettings } from "../consent/CookieConsent.js";
import { ROW } from "./nav.js";

/**
 * The frame of the pages a customer works in (ADR-0030): the logo, the way to the docs, and
 * nothing to sell. The bar stays at the top of the page instead of following the scroll.
 */
const { app, nav, brand } = common;

export function AppHeader(): JSX.Element {
  return (
    <header data-site-header="" data-shape="rest" className="bar app-bar">
      <div className="bar-box">
        <div className="bar-row">
          <Link to={app.home.href} aria-label={app.home.label} className="bar-logo">
            <Mark decorative size={26} slit="var(--ground)" />
            <span aria-hidden="true" className="font-stencil text-xl uppercase tracking-[0.04em]">
              {brand.wordmark}
            </span>
          </Link>
          <nav aria-label={nav.label} className="flex items-center gap-1">
            {app.links.map((l) => (
              <Link key={l.href} to={l.href} className="bar-link">
                {l.label}
              </Link>
            ))}
          </nav>
        </div>
      </div>
    </header>
  );
}

export function AppFooter(): JSX.Element {
  return (
    <footer className="night border-t border-[color:var(--rule)]">
      <div
        className={`mx-auto flex w-full flex-wrap items-center justify-end gap-x-8 gap-y-2 py-6 text-sm text-[color:var(--fg-muted)] ${ROW}`}
      >
        <ul className="flex flex-wrap gap-x-6">
          {app.legal.map((l) => (
            <li key={l.href}>
              <Link
                to={l.href}
                className="inline-flex min-h-11 items-center hover:text-[color:var(--fg)]"
              >
                {l.label}
              </Link>
            </li>
          ))}
          <li>
            <CookieSettings className="inline-flex min-h-11 items-center hover:text-[color:var(--fg)]" />
          </li>
        </ul>
      </div>
    </footer>
  );
}
