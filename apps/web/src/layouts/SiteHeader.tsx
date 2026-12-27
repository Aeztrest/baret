import { common } from "@baret/content";
import { Mark } from "@baret/ui";
import { Menu, X } from "lucide-react";
import { type JSX, useEffect, useId, useRef, useState } from "react";
import { NavLink } from "react-router";
import { warm } from "../routes.js";
import { MobileMenu } from "./MobileMenu.js";
import { NAV, ROW } from "./nav.js";

/**
 * The site header: the logo, the page links, sign in and one action. A flat plate with a rule
 * under it, the same on every page. Under 1024 px the links move to a sheet (MobileMenu:
 * focus trap, Escape).
 */
export function SiteHeader({ pathname }: { pathname: string }): JSX.Element {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);

  // A new page closes the sheet.
  // biome-ignore lint/correctness/useExhaustiveDependencies: close on every path change
  useEffect(() => setOpen(false), [pathname]);

  return (
    <header
      data-site-header=""
      className="sticky top-0 z-40 h-14 border-b border-[color:var(--rule-strong)] bg-[color:var(--ground)]"
    >
      <div className={`mx-auto flex h-full w-full items-center justify-between gap-3 ${ROW}`}>
        <a
          href={common.nav.home.href}
          aria-label={common.nav.home.label}
          className="flex min-h-11 min-w-11 shrink-0 items-center gap-2"
        >
          <Mark decorative size={24} slit="var(--ground)" />
          <span
            aria-hidden="true"
            className="font-stencil text-xl uppercase tracking-[0.04em] max-[374px]:hidden"
          >
            {common.brand.wordmark}
          </span>
        </a>

        <nav aria-label={common.nav.label} className="mr-auto ml-8 hidden min-w-0 lg:block">
          <ul className="flex items-center gap-1">
            {NAV.map((route) => (
              <li key={route.key}>
                <NavLink
                  to={route.path}
                  data-nav-item=""
                  viewTransition
                  onPointerEnter={() => warm(route.key)}
                  onFocus={() => warm(route.key)}
                  className={({ isActive }) =>
                    `inline-flex min-h-11 items-center px-3 text-[0.9375rem] font-medium transition-colors duration-150 hover:text-[color:var(--fg)] ${isActive ? "text-[color:var(--fg)] underline decoration-2 underline-offset-[0.4em]" : "text-[color:var(--fg-muted)]"}`
                  }
                >
                  {route.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <a
            href={common.nav.signIn.href}
            className="hidden min-h-11 items-center px-3 text-[0.9375rem] font-medium text-[color:var(--fg-muted)] hover:text-[color:var(--fg)] lg:inline-flex"
          >
            {common.nav.signIn.label}
          </a>
          <a href={common.nav.cta.href} className="btn btn-ink !min-h-10 text-[0.9375rem]">
            {common.nav.cta.label}
          </a>
          <button
            ref={toggleRef}
            type="button"
            aria-expanded={open}
            aria-controls={menuId}
            aria-label={open ? common.nav.menu.close : common.nav.menu.open}
            onClick={() => setOpen((o) => !o)}
            className="-mr-2.5 inline-flex size-11 items-center justify-center lg:hidden"
          >
            {open ? (
              <X aria-hidden="true" className="size-6" strokeWidth={1.75} />
            ) : (
              <Menu aria-hidden="true" className="size-6" strokeWidth={1.75} />
            )}
          </button>
        </div>
      </div>

      {open ? (
        <MobileMenu
          id={menuId}
          onClose={(restoreFocus) => {
            setOpen(false);
            if (restoreFocus) toggleRef.current?.focus();
          }}
        />
      ) : null}
    </header>
  );
}
