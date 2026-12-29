import { ArrowRight, ArrowUpRight } from "lucide-react";
import type { JSX } from "react";
import { Link } from "react-router";
import { isExternal, NewTabLink } from "../components/NewTabLink.js";

/** A link that stands on its own line: underlined text and an arrow. */
export function TextLink({ href, label }: { href: string; label: string }): JSX.Element {
  if (isExternal(href)) {
    return (
      <NewTabLink href={href} className="text-link">
        {label}
        <ArrowUpRight aria-hidden="true" className="size-4" strokeWidth={2} />
      </NewTabLink>
    );
  }
  return (
    <Link to={href} viewTransition className="text-link">
      {label}
      <ArrowRight aria-hidden="true" className="size-4" strokeWidth={2} />
    </Link>
  );
}
