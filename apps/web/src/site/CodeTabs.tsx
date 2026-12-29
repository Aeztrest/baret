import { CopyButton } from "@baret/web-ui/components/CopyButton";
import { type JSX, type KeyboardEvent, useId, useRef, useState } from "react";

export interface CodeTab {
  readonly id: string;
  readonly label: string;
  readonly code: string;
}

/** Code samples behind tabs (the WAI-ARIA tabs pattern: arrows move, one tab stop). */
export function CodeTabs({
  label,
  tabs,
  copy,
}: {
  label: string;
  tabs: readonly CodeTab[];
  copy: { readonly label: string; readonly done: string };
}): JSX.Element {
  const id = useId();
  const [active, setActive] = useState(0);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const tab = tabs[active];
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    const next = (active + step + tabs.length) % tabs.length;
    setActive(next);
    buttons.current[next]?.focus();
  };
  return (
    <div className="code">
      <div className="code-bar">
        <div role="tablist" aria-label={label}>
          {tabs.map((t, i) => (
            <button
              key={t.id}
              ref={(el) => {
                buttons.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`${id}-${t.id}`}
              aria-selected={i === active}
              aria-controls={`${id}-panel`}
              tabIndex={i === active ? 0 : -1}
              onClick={() => setActive(i)}
              onKeyDown={onKey}
            >
              {t.label}
            </button>
          ))}
        </div>
        {tab ? <CopyButton text={tab.code} label={copy.label} done={copy.done} inverse /> : null}
      </div>
      <pre
        id={`${id}-panel`}
        role="tabpanel"
        aria-labelledby={tab ? `${id}-${tab.id}` : undefined}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region needs a tab stop
        tabIndex={0}
      >
        {tab?.code}
      </pre>
    </div>
  );
}
