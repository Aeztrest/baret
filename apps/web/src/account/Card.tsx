import type { JSX, ReactNode } from "react";

/** A titled box of the dashboard; `flush` lets a table reach its edges. */
export function Card({
  id,
  title,
  note,
  action,
  flush = false,
  children,
}: {
  id: string;
  title: string;
  note?: string;
  action?: ReactNode;
  flush?: boolean;
  children: ReactNode;
}): JSX.Element {
  return (
    <section className="con-card" aria-labelledby={id}>
      <header>
        <div>
          <h2 id={id}>{title}</h2>
          {note ? <p>{note}</p> : null}
        </div>
        {action}
      </header>
      <div data-flush={flush ? "" : undefined}>{children}</div>
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }): JSX.Element {
  return <p className="con-empty">{children}</p>;
}
