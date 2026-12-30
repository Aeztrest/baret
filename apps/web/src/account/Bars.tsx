import { account } from "@baret/content";
import { ChartColumn, Table2 } from "lucide-react";
import { type JSX, useState } from "react";

/** One value a day as bars, with the same numbers as a table one press away. */
const copy = account.chart;
export interface Bar {
  /** A UTC day, "2026-12-30". */
  readonly label: string;
  readonly value: number;
}

const short = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const dayName = (iso: string) => short.format(new Date(`${iso}T00:00:00Z`));

/** The first round number at or above `max`: the top of the scale. */
export function ceiling(max: number): number {
  if (max <= 0) return 1;
  const unit = 10 ** Math.floor(Math.log10(max));
  return ([1, 2, 4, 5, 10].find((m) => m * unit >= max) ?? 10) * unit;
}

export function Bars({
  data,
  title,
  unit,
  format,
  whole = false,
  controls,
}: {
  data: readonly Bar[];
  title: string;
  unit: string;
  format: (value: number) => string;
  /** The values are counts: no half on the scale. */
  whole?: boolean;
  controls?: JSX.Element | undefined;
}): JSX.Element {
  const [at, setAt] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const top = Math.max(ceiling(Math.max(0, ...data.map((d) => d.value))), whole ? 2 : 0);
  const shown = at === null ? null : data[at];
  const every = Math.max(1, Math.ceil(data.length / 6));
  const Icon = asTable ? ChartColumn : Table2;
  return (
    <div className="chart">
      <div className="chart-bar">
        <p className="chart-read" data-numeric>
          {shown ? (
            <>
              <strong>
                {format(shown.value)} {unit}
              </strong>{" "}
              {dayName(shown.label)}
            </>
          ) : (
            title
          )}
        </p>
        <div className="flex items-center gap-2">
          {controls}
          <button
            type="button"
            className="icon-btn"
            aria-label={asTable ? copy.chart : copy.table}
            title={asTable ? copy.chart : copy.table}
            onClick={() => setAsTable(!asTable)}
          >
            <Icon aria-hidden="true" className="size-4" />
          </button>
        </div>
      </div>
      {asTable ? (
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling box must be reachable by keyboard.
        <section className="chart-table" tabIndex={0} aria-label={title}>
          <table className="data">
            <thead>
              <tr>
                <th scope="col">{copy.day}</th>
                <th scope="col" className="num">
                  {unit}
                </th>
              </tr>
            </thead>
            <tbody>
              {[...data].reverse().map((d) => (
                <tr key={d.label}>
                  <th scope="row">{dayName(d.label)}</th>
                  <td className="num">{format(d.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : (
        <div className="plot" aria-hidden="true">
          <div className="plot-scale">
            {[top, top / 2, 0].map((v) => (
              <span key={v}>{format(v)}</span>
            ))}
          </div>
          <div className="plot-bars" onPointerLeave={() => setAt(null)}>
            {data.map((d, i) => (
              <span
                key={d.label}
                data-on={at === i ? "" : undefined}
                onPointerEnter={() => setAt(i)}
                onPointerDown={() => setAt(i)}
              >
                <i style={{ height: `${(d.value / top) * 100}%` }} />
              </span>
            ))}
          </div>
          <div className="plot-days">
            {data.map((d, i) => (
              <span key={d.label}>{i % every === 0 ? dayName(d.label) : ""}</span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** The same days, small and without a scale: only the shape, beside a number. */
export function Spark({ data }: { data: readonly Bar[] }): JSX.Element {
  const top = Math.max(...data.map((d) => d.value), 0) || 1;
  return (
    <span className="spark" aria-hidden="true">
      {data.map((d) => (
        <i key={d.label} style={{ height: `${(d.value / top) * 100}%` }} />
      ))}
    </span>
  );
}
