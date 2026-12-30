import type { JSX } from "react";
import { Link } from "react-router";
import { chainPath } from "./chainRoutes.js";

/** A chain's name, linked to its page. */
export function ChainLink({ id, name }: { id: string; name: string }): JSX.Element {
  const path = chainPath(id);
  if (!path) return <>{name}</>;
  return (
    <Link to={path} viewTransition className="chain-link">
      {name}
    </Link>
  );
}
