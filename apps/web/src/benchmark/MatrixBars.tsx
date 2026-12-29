import { home } from "@baret/content";
import { fill } from "@baret/web-ui/lib/util";
import type { JSX } from "react";
import { Count } from "../site/Count.js";
import { report, totalOf } from "./report.js";

/** Harmful and ordinary transactions by the verdict they got, one full-width bar each. */
const copy = home.proof;
const VERDICTS = ["blocked", "caution", "safe"] as const;

export function MatrixBars(): JSX.Element {
  return (
    <div className="bars">
      {(["harmful", "benign"] as const).map((kind) => {
        const row = report.matrix[kind];
        const total = totalOf(row);
        return (
          <div key={kind}>
            <p className="bars-title">{fill(copy[kind], { count: String(total) })}</p>
            <ul className="bars-row">
              {VERDICTS.filter((v) => row[v] > 0).map((v) => (
                <li key={v} data-verdict={v} style={{ flexGrow: row[v] }}>
                  <strong>
                    <Count to={row[v]} />
                  </strong>{" "}
                  <span>{copy.bars[v]}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
