import { common } from "@baret/content";
import { Mark } from "@baret/ui";
import { ArrowUpRight } from "lucide-react";
import type { JSX } from "react";
import { Link, NavLink } from "react-router";
import { isExternal, NewTabLink } from "../components/NewTabLink.js";
import { routeKeyFor, warm } from "../routes.js";
import { AskAi } from "./AskAi.js";
import { useGlide } from "./useGlide.js";

const menu = common.nav.menu;

function warmHref(href: string): void {
  const key = routeKeyFor(href);
  if (key) warm(key);
}

/** What the bar holds when it is open. SiteHeader opens and closes it. */
export function SiteMenu({
  pathname,
  onFollow,
}: {
  pathname: string;
  onFollow: () => void;
}): JSX.Element {
  const { row, light, follow } = useGlide<HTMLUListElement, HTMLLIElement>(pathname);

  return (
    <div className="bar-menu">
      <div className="bar-menu-in">
        <div className="grid gap-x-8 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
          <nav aria-label={menu.pages}>
            <ul ref={row} className="relative" {...follow}>
              <li ref={light} aria-hidden="true" className="glide" />
              {menu.main.map((link) => (
                <li key={link.href}>
                  <NavLink
                    to={link.href}
                    data-glide=""
                    viewTransition
                    onClick={onFollow}
                    onPointerEnter={() => warmHref(link.href)}
                    onFocus={() => warmHref(link.href)}
                    className="menu-row"
                  >
                    <span>
                      <strong>{link.label}</strong>
                      <small>{link.body}</small>
                    </span>
                    <Mark decorative size={34} slit="var(--surface)" />
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>

          <div className="grid grid-cols-2 content-start gap-x-6 gap-y-5 px-3 pt-5 pb-3 md:pt-3">
            {menu.groups.map((group) => (
              <nav key={group.title} aria-label={group.title}>
                <h2 className="font-sans text-sm font-semibold tracking-normal">{group.title}</h2>
                <ul className="mt-1">
                  {group.links.map((link) => (
                    <li key={link.href}>
                      {isExternal(link.href) ? (
                        <NewTabLink href={link.href} className="menu-small">
                          {link.label}
                          <ArrowUpRight
                            aria-hidden="true"
                            className="size-3.5"
                            strokeWidth={1.75}
                          />
                        </NewTabLink>
                      ) : (
                        <Link to={link.href} onClick={onFollow} className="menu-small">
                          {link.label}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </nav>
            ))}
          </div>
        </div>

        <div className="mx-3 mt-2 border-t border-[color:var(--rule)] pt-1.5">
          <AskAi inline />
        </div>

        <div className="mx-3 mt-2 flex items-center border-t border-[color:var(--rule)] pt-1.5 lg:hidden">
          <Link
            to={common.nav.signIn.href}
            viewTransition
            onClick={onFollow}
            className="menu-small font-medium"
          >
            {common.nav.signIn.label}
          </Link>
        </div>
      </div>
    </div>
  );
}
