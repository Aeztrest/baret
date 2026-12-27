import { common } from "@baret/content";
import { Mark } from "@baret/ui";
import { type JSX, useEffect, useId, useRef, useState } from "react";
import { Link, NavLink } from "react-router";
import { warm } from "../routes.js";
import { useBarStops } from "./barStops.js";
import { NAV } from "./nav.js";
import { SiteMenu } from "./SiteMenu.js";
import { useGlide } from "./useGlide.js";

/**
 * The site header, one bar with three shapes: no bar at the top of a page, a floating bar once
 * it scrolls, and the same bar opened downwards as the menu. bar.css holds the shapes.
 */

function BarLinks({ pathname, off }: { pathname: string; off: boolean }): JSX.Element {
  const { row, light, follow } = useGlide<HTMLElement, HTMLSpanElement>(pathname);
  return (
    <nav
      ref={row}
      aria-label={common.nav.label}
      inert={off}
      className={`bar-links ${off ? "opacity-0" : ""}`}
      {...follow}
    >
      <span ref={light} aria-hidden="true" className="glide" />
      {NAV.map((route) => (
        <NavLink
          key={route.key}
          to={route.path}
          data-nav-item=""
          data-glide=""
          viewTransition
          onPointerEnter={() => warm(route.key)}
          onFocus={() => warm(route.key)}
          className="bar-link"
        >
          {route.label}
        </NavLink>
      ))}
    </nav>
  );
}

/** The open page's sections, once its own row of them has scrolled away (under 1024 px). */
function BarStops({ off }: { off: boolean }): JSX.Element | null {
  const { stops, label, current, shown } = useBarStops();
  const { row, light, follow } = useGlide<HTMLUListElement, HTMLLIElement>(current);
  const up = shown && !off;

  // Keeps the current section in sight in a row that is wider than the bar.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `current` moves the marked link
  useEffect(() => {
    const list = row.current;
    const link = list?.querySelector<HTMLElement>("[aria-current]");
    if (list && link) {
      list.scrollLeft = link.offsetLeft - (list.clientWidth - link.offsetWidth) / 2;
    }
  }, [current, row]);

  if (stops.length === 0) return null;
  return (
    <div data-bar-stops="" className="bar-floor is-stops" data-up={up || undefined} inert={!up}>
      <div>
        <nav aria-label={label}>
          <ul ref={row} className="bar-stops" {...follow}>
            <li ref={light} aria-hidden="true" className="glide" />
            {stops.map((stop) => (
              <li key={stop.id} className="shrink-0">
                <a
                  href={`#${stop.id}`}
                  data-glide=""
                  aria-current={current === stop.id ? "location" : undefined}
                  className="bar-link"
                >
                  {stop.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </div>
  );
}

/** A rounded square drawn from the middle of its top edge, so the frame closes clockwise. */
const FRAME = "M20 1H32A7 7 0 0 1 39 8V32A7 7 0 0 1 32 39H8A7 7 0 0 1 1 32V8A7 7 0 0 1 8 1Z";

export function SiteHeader({ pathname }: { pathname: string }): JSX.Element {
  // The path the menu was opened on: a new page closes it in the same render, before focus
  // moves to that page's main region.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const [down, setDown] = useState(false);
  const menuId = useId();
  const bar = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const read = () => {
      const room = document.documentElement.scrollHeight - window.innerHeight;
      setDown(window.scrollY > 12);
      // A page that fits the window has nothing to read down.
      const part = room < 4 ? 0 : Math.min(1, Math.max(0, window.scrollY / room));
      toggle.current?.style.setProperty("--read", part.toFixed(4));
    };
    read();
    const sizes = new ResizeObserver(read);
    sizes.observe(document.body);
    window.addEventListener("scroll", read, { passive: true });
    return () => {
      sizes.disconnect();
      window.removeEventListener("scroll", read);
    };
  }, []);

  // While the menu is open everything beside the bar is off for the keyboard and for screen
  // readers, the page behind does not scroll, and Escape closes the menu.
  useEffect(() => {
    if (!open || !bar.current) return;
    const off: HTMLElement[] = [];
    for (let n: HTMLElement | null = bar.current; n && n !== document.body; n = n.parentElement) {
      for (const beside of n.parentElement?.children ?? []) {
        if (beside === n || !(beside instanceof HTMLElement) || beside.inert) continue;
        beside.inert = true;
        off.push(beside);
      }
    }
    const root = document.documentElement;
    root.style.overflow = "hidden";
    root.style.scrollbarGutter = "stable";
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpenOn(null);
      toggle.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      for (const el of off) el.inert = false;
      root.style.overflow = "";
      root.style.scrollbarGutter = "";
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // A link to the open page brings no new page to take the focus, so the button gets it back.
  const followed = () => {
    const link = document.activeElement;
    if (link instanceof HTMLAnchorElement && link.pathname === window.location.pathname) {
      toggle.current?.focus();
    }
    setOpenOn(null);
  };

  return (
    <header
      ref={bar}
      data-site-header=""
      data-shape={open ? "open" : down ? "bar" : "rest"}
      className="bar"
    >
      {/* A click beside the menu closes it. Keyboard users have Escape and the button. */}
      <div aria-hidden="true" className="bar-scrim" onClick={() => setOpenOn(null)} />
      <div className="bar-box">
        <div className="bar-row">
          <Link
            to={common.nav.home.href}
            aria-label={common.nav.home.label}
            onClick={() => setOpenOn(null)}
            className="bar-logo"
          >
            <Mark decorative size={26} slit={down || open ? "var(--surface)" : "var(--ground)"} />
            <span
              aria-hidden="true"
              className="font-stencil text-xl uppercase tracking-[0.04em] max-[339px]:hidden"
            >
              {common.brand.wordmark}
            </span>
          </Link>

          <BarLinks pathname={pathname} off={open} />

          <div className="flex shrink-0 items-center gap-1.5">
            <Link
              to={common.nav.signIn.href}
              viewTransition
              className="bar-link bar-door max-lg:hidden"
            >
              {common.nav.signIn.label}
            </Link>
            {/* At the top the page has its own orange button; once it is gone the bar has it. */}
            <Link
              to={common.nav.cta.href}
              viewTransition
              onClick={() => setOpenOn(null)}
              className={`btn ${down && !open ? "btn-primary" : ""}`}
            >
              {common.nav.cta.label}
            </Link>
            <button
              ref={toggle}
              type="button"
              aria-expanded={open}
              aria-controls={menuId}
              aria-label={open ? common.nav.menu.close : common.nav.menu.open}
              onClick={() => setOpenOn(open ? null : pathname)}
              className="bar-toggle"
            >
              <svg viewBox="0 0 40 40" aria-hidden="true">
                <path d={FRAME} />
                <path d={FRAME} pathLength={1} className="bar-read" />
              </svg>
              <span aria-hidden="true" className="bar-line" />
              <span aria-hidden="true" className="bar-line" />
            </button>
          </div>
        </div>

        <BarStops off={open} />

        <div id={menuId} className="bar-floor" data-up={open || undefined} inert={!open}>
          <div>
            <SiteMenu pathname={pathname} onFollow={followed} />
          </div>
        </div>
      </div>
    </header>
  );
}
