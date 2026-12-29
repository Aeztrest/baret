import { brand, common } from "@baret/content";
import { fill } from "@baret/web-ui/lib/util";
import { Check, Copy } from "lucide-react";
import { type CSSProperties, type JSX, useEffect, useState } from "react";
import { PALETTE, VERDICTS } from "./palette.js";

const copy = brand.colours;

/** Which value was copied last, or which one the browser refused. */
type Answer = { readonly hex: string; readonly ok: boolean } | null;

export function Colours(): JSX.Element {
  const [answer, setAnswer] = useState<Answer>(null);
  useEffect(() => {
    if (!answer) return;
    const timer = setTimeout(() => setAnswer(null), answer.ok ? 2000 : 8000);
    return () => clearTimeout(timer);
  }, [answer]);

  const take = async (hex: string) => {
    try {
      await navigator.clipboard.writeText(hex);
      setAnswer({ hex, ok: true });
    } catch {
      setAnswer({ hex, ok: false });
    }
  };
  const done = (hex: string) => answer?.ok === true && answer.hex === hex;
  const value = (hex: string) => (
    <span className="swatch-value">
      <code>{done(hex) ? copy.copied : hex}</code>
      {done(hex) ? (
        <Check aria-hidden="true" className="size-4" />
      ) : (
        <Copy aria-hidden="true" className="size-4" />
      )}
    </span>
  );

  return (
    <>
      <ul className="swatches">
        {PALETTE.map(({ id, hex, on }) => (
          <li key={id}>
            <button
              type="button"
              className="swatch"
              style={{ background: hex, color: on } as CSSProperties}
              aria-label={fill(copy.copy, { name: copy.names[id].name, hex })}
              aria-describedby={`use-${id}`}
              onClick={() => void take(hex)}
            >
              <strong>{copy.names[id].name}</strong>
              <span id={`use-${id}`}>{copy.names[id].use}</span>
              {value(hex)}
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-6 max-w-[56ch] text-[color:var(--fg-muted)]">{copy.print}</p>

      <div className="verdict-colours">
        <div>
          <h3>{copy.verdicts.title}</h3>
          <p>{copy.verdicts.body}</p>
        </div>
        <ul>
          {VERDICTS.map(({ id, hex, onDark }) => {
            const name = common.verdicts[id].label;
            return (
              <li key={id}>
                <span aria-hidden="true" className="verdict-chip" style={{ background: hex }}>
                  <i style={{ background: onDark }} />
                </span>
                <strong>{name}</strong>
                <button
                  type="button"
                  aria-label={fill(copy.copy, { name, hex })}
                  onClick={() => void take(hex)}
                >
                  {value(hex)}
                </button>
                <button
                  type="button"
                  aria-label={fill(copy.copy, {
                    name: `${name}, ${copy.verdicts.onDark}`,
                    hex: onDark,
                  })}
                  onClick={() => void take(onDark)}
                >
                  <small>{copy.verdicts.onDark}</small>
                  {value(onDark)}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <p role="status" className={answer && !answer.ok ? "mt-4" : "sr-only"}>
        {answer ? (answer.ok ? copy.copied : fill(copy.failed, { hex: answer.hex })) : ""}
      </p>
    </>
  );
}
