import type { FindingDraft } from "./adapters.js";

/**
 * Addresses that copy the look of another one (LOOKALIKE_ADDRESS), for every family. A wallet
 * shows the first and last characters, so address poisoning grinds exactly those. What counts
 * as "looks the same" depends on how a family writes its addresses, so each adapter passes its
 * own `alike`; which pairs are compared, and how a copy is reported, is the same everywhere.
 */
export interface LookalikeInput {
  /** Every address the request pays, calls or grants something to. */
  named: readonly string[];
  /** Addresses Baret vouches for on this chain. Never reported as a copy. */
  known: ReadonlySet<string>;
  /** The user's own account. */
  self: string;
  /** The payee a 402 asked for, when there is one. */
  payee: string | null;
  /** Accounts the user paid lately. */
  pastPayees: readonly string[];
  /** Accounts in the user's history that the user never paid: where a copy is planted. */
  marks: readonly string[];
  alike(a: string, b: string): boolean;
}

/** How many characters two strings share at the start and at the end. */
export function sharedEnds(a: string, b: string): { head: number; tail: number } {
  const n = Math.min(a.length, b.length);
  let head = 0;
  while (head < n && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < n && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  return { head, tail };
}

export function lookalikeFindings(i: LookalikeInput): FindingDraft[] {
  const named = [...new Set(i.named)];
  const past = new Set(i.pastPayees);
  const marks = new Set(i.marks);
  const references = [...new Set([...i.known, i.self, ...named, ...past])];
  const out: FindingDraft[] = [];
  const reported = new Set<string>();
  for (const suspect of named) {
    // An address the user really paid is the original, not the copy.
    if (i.known.has(suspect) || suspect === i.self || past.has(suspect)) continue;
    for (const expected of references) {
      if (suspect === expected || !i.alike(suspect, expected)) continue;
      // Two unknown addresses that copy each other: one finding for the pair.
      const pair = [suspect, expected].sort().join();
      if (reported.has(pair)) continue;
      reported.add(pair);
      out.push({
        code: "LOOKALIKE_ADDRESS",
        values: { address: suspect, expected },
        details: {
          imitates: i.known.has(expected)
            ? "known"
            : expected === i.self
              ? "self"
              : past.has(expected)
                ? "history"
                : expected === i.payee
                  ? "payee"
                  : "request",
          // The copy already sits in the user's history without ever being paid: planted.
          planted: marks.has(suspect),
        },
      });
    }
  }
  return out;
}
