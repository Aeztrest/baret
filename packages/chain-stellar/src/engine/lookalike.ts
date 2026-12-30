import { sharedEnds } from "@baret/core";

/** Base32 characters that must match at the end, and at both ends in total, after the G or C. */
const MIN_HEAD = 2;
const MIN_TAIL = 3;
const MIN_TOTAL = 6;

/**
 * Whether two different Stellar addresses look the same in a wallet (`GABC…WXYZ`). The first
 * character is the kind of address (G account, C contract) and says nothing, and the second is
 * one of four letters, so six matching characters after the first are about 27 bits: a chance
 * match once in some 130 million pairs, as on EVM.
 */
export function looksAlike(a: string, b: string): boolean {
  if (a === b || a[0] !== b[0]) return false;
  const { head, tail } = sharedEnds(a.slice(1), b.slice(1));
  return head >= MIN_HEAD && tail >= MIN_TAIL && head + tail >= MIN_TOTAL;
}
