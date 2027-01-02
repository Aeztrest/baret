import { common, account as copy } from "@baret/content";
import { Mark } from "@baret/ui";
import { fill } from "@baret/web-ui/lib/util";
import {
  Activity,
  ArrowLeftRight,
  BookOpen,
  Bot,
  ChevronsUpDown,
  LayoutDashboard,
  LogOut,
  type LucideIcon,
  Menu,
  Pause,
  Play,
  Settings,
  ShieldCheck,
  Tag,
  X,
} from "lucide-react";
import { type JSX, type ReactNode, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { CookieSettings } from "../consent/CookieConsent.js";
import type { Live } from "./useLive.js";
import { timeOf } from "./when.js";

/**
 * The dashboard's frame (TF.25): the views and the profile on the left, the page on the right.
 * It replaces the header and the footer of the customer's pages while an owner is signed in.
 */
export const VIEWS = [
  "overview",
  "agents",
  "approvals",
  "payments",
  "checks",
  "settings",
  "connect",
] as const;
export type View = (typeof VIEWS)[number];

/** Where a view lives; the overview is the bare address. */
export function to(view: View, more: Record<string, string> = {}): { search: string } {
  const query = new URLSearchParams({ ...(view === "overview" ? {} : { view }), ...more });
  const text = query.toString();
  return { search: text ? `?${text}` : "" };
}

const GROUPS: { label: string | null; items: { view: View; icon: LucideIcon }[] }[] = [
  { label: null, items: [{ view: "overview", icon: LayoutDashboard }] },
  {
    label: copy.nav.control,
    items: [
      { view: "agents", icon: Bot },
      { view: "approvals", icon: ShieldCheck },
    ],
  },
  {
    label: copy.nav.activity,
    items: [
      { view: "payments", icon: ArrowLeftRight },
      { view: "checks", icon: Activity },
    ],
  },
];

function Profile({
  name,
  current,
  onSignOut,
}: {
  name: string;
  current: boolean;
  onSignOut: () => void;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("focusin", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("focusin", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <div className="side-profile" ref={box}>
      {open ? (
        <ul id="profile-menu">
          <li>
            <Link to={to("settings")} className="side-link" onClick={() => setOpen(false)}>
              <Settings aria-hidden="true" />
              {copy.nav.settings}
            </Link>
          </li>
          <li>
            <button type="button" className="side-link" onClick={onSignOut}>
              <LogOut aria-hidden="true" />
              {copy.signOut}
            </button>
          </li>
        </ul>
      ) : null}
      <button
        ref={button}
        type="button"
        className="side-link"
        aria-expanded={open}
        aria-controls="profile-menu"
        data-current={current ? "" : undefined}
        onClick={() => setOpen(!open)}
      >
        <span aria-hidden="true" className="avatar">
          {name.slice(0, 1).toUpperCase()}
        </span>
        <span className="sr-only">{copy.nav.profile}</span>
        <span className="truncate">{name}</span>
        <ChevronsUpDown aria-hidden="true" className="ml-auto" />
      </button>
    </div>
  );
}

export function Console({
  view,
  title,
  crumb,
  name,
  waiting,
  plan,
  planName,
  live,
  onSignOut,
  children,
}: {
  view: View;
  title: string;
  /** The list this page belongs to, before its title. */
  crumb?: { label: string; view: View } | undefined;
  name: string;
  /** Approvals waiting for the owner. */
  waiting: number;
  /** This month's checks, once they are known. */
  plan: string | null;
  planName: string;
  live: Live;
  onSignOut: () => void;
  children: ReactNode;
}): JSX.Element {
  const [menu, setMenu] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(title + view);
  // A new view: its title takes the focus, as a page load would.
  useEffect(() => {
    if (shown.current === title + view) return;
    shown.current = title + view;
    setMenu(false);
    heading.current?.focus({ preventScroll: true });
  }, [title, view]);

  const state = live.updatedAt
    ? fill(live.failed ? copy.live.failed : live.paused ? copy.live.paused : copy.live.updated, {
        time: timeOf(live.updatedAt),
      })
    : live.failed
      ? copy.live.never
      : copy.live.first;
  const Toggle = live.paused ? Play : Pause;
  const MenuIcon = menu ? X : Menu;

  return (
    <div className="console">
      <aside className="side" data-open={menu ? "" : undefined}>
        <div className="side-head">
          <Link to={to("overview")} aria-label={common.app.home.label} className="side-logo">
            <Mark decorative size={24} slit="var(--side)" />
            <span aria-hidden="true" className="font-stencil text-xl uppercase tracking-[0.04em]">
              {common.brand.wordmark}
            </span>
          </Link>
          <span className="tag">{copy.nav.early}</span>
          <button
            type="button"
            className="icon-btn side-menu"
            aria-expanded={menu}
            aria-controls="side-body"
            aria-label={menu ? common.nav.menu.close : common.nav.menu.open}
            onClick={() => setMenu(!menu)}
          >
            <MenuIcon aria-hidden="true" className="size-5" />
          </button>
        </div>
        <div id="side-body" className="side-body">
          <nav aria-label={copy.title}>
            {GROUPS.map((g) => (
              <div key={g.label ?? "top"} className="side-group">
                {g.label ? <p>{g.label}</p> : null}
                <ul>
                  {g.items.map(({ view: v, icon: Icon }) => (
                    <li key={v}>
                      <Link
                        to={to(v)}
                        className="side-link"
                        aria-current={
                          view === v || (v === "agents" && view === "connect") ? "page" : undefined
                        }
                        onClick={() => setMenu(false)}
                      >
                        <Icon aria-hidden="true" />
                        {copy.views[v]}
                        {v === "approvals" && waiting > 0 ? (
                          <span className="badge">
                            {waiting}
                            <span className="sr-only"> {copy.nav.waiting}</span>
                          </span>
                        ) : null}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
          <ul className="side-help">
            {common.app.links.map((l) => {
              const Icon = l.href === "/docs" ? BookOpen : Tag;
              return (
                <li key={l.href}>
                  <Link to={l.href} className="side-link">
                    <Icon aria-hidden="true" />
                    {l.label}
                  </Link>
                </li>
              );
            })}
          </ul>
          <Profile name={name} current={view === "settings"} onSignOut={onSignOut} />
          {plan ? (
            <Link to={to("checks")} className="side-plan">
              <span>{fill(copy.nav.plan, { plan: planName })}</span>
              <span>{plan}</span>
            </Link>
          ) : null}
        </div>
      </aside>
      <div className="page">
        <header className="page-bar">
          <div className="min-w-0">
            {crumb ? (
              <p className="crumb">
                <Link to={to(crumb.view)}>{crumb.label}</Link> <span aria-hidden="true">/</span>
              </p>
            ) : null}
            <h1 ref={heading} tabIndex={-1}>
              {title}
            </h1>
          </div>
          <div className="page-tools">
            <p
              className="live-state"
              data-state={live.failed ? "failed" : live.paused ? "paused" : "live"}
              role={live.failed ? "alert" : undefined}
            >
              {state}
            </p>
            <button
              type="button"
              className="icon-btn"
              aria-label={live.paused ? copy.live.resume : copy.live.pause}
              title={live.paused ? copy.live.resume : copy.live.pause}
              onClick={() => live.setPaused(!live.paused)}
            >
              <Toggle aria-hidden="true" className="size-4" />
            </button>
            {view === "connect" ? null : (
              <Link to={to("connect")} className="btn btn-ink">
                {copy.create.title}
              </Link>
            )}
          </div>
        </header>
        <div className="page-body">{children}</div>
        <footer className="page-foot">
          <ul>
            {common.app.legal.map((l) => (
              <li key={l.href}>
                <Link to={l.href}>{l.label}</Link>
              </li>
            ))}
            <li>
              <CookieSettings className="" />
            </li>
          </ul>
        </footer>
      </div>
    </div>
  );
}
