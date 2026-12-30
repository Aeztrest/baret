import { sharedEnds } from "@baret/core";

/** Hex characters that must match at each end, and in total, as on EVM. */
const MIN_END = 3;
const MIN_TOTAL = 7;
const HEX = /^(0x)?([0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * Whether two different NEAR accounts look the same. An implicit account is a long hex string
 * a wallet shortens, so its ends are compared, as on EVM. A named account is read whole, so the
 * copy swaps characters that look alike instead: `rn` for `m`, `1` or `i` for `l`, `0` for `o`,
 * or another separator (`usdt-tether.near`).
 */
export function looksAlike(a: string, b: string): boolean {
  if (a === b) return false;
  const x = HEX.exec(a);
  const y = HEX.exec(b);
  if (x && y) {
    if (x[2]?.length !== y[2]?.length) return false;
    const { head, tail } = sharedEnds(x[2] as string, y[2] as string);
    return head >= MIN_END && tail >= MIN_END && head + tail >= MIN_TOTAL;
  }
  if (x || y) return false;
  return skeleton(a) === skeleton(b);
}

function skeleton(account: string): string {
  return account
    .replaceAll("rn", "m")
    .replaceAll("vv", "w")
    .replace(/[1i]/g, "l")
    .replaceAll("0", "o")
    .replace(/[-_.]/g, ".");
}
