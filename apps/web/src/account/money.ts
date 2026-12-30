import { getChain } from "@baret/chains";
import { fromBaseUnits } from "@baret/core";
import type { Agent, Budget, DaySpending } from "./api.js";

/**
 * Sums over chains. Only the same symbol on the same kind of network adds up: USDC on two
 * mainnets does, USDC on a testnet never joins real money. An asset with no decimals in the
 * chain's settings is left out of sums and shown on its own (amount.ts).
 */
const SCALE = 18;

export interface Coin {
  /** "<network>:<symbol>" */
  readonly key: string;
  readonly symbol: string;
  readonly testnet: boolean;
  /** The chain's dollar asset, which leads. */
  readonly dollar: boolean;
}

export function coinOf(chainId: string, asset: string): (Coin & { decimals: number }) | null {
  const chain = getChain(chainId);
  const meta = [chain?.usdc, chain?.nativeAsset].find(
    (a) => a?.id.toLowerCase() === asset.toLowerCase(),
  );
  // More decimals than the common scale would lose digits (NEAR has 24): scaled down below.
  return chain && meta
    ? {
        key: `${chain.network}:${meta.symbol}`,
        symbol: meta.symbol,
        testnet: chain.network !== "mainnet",
        dollar: meta === chain.usdc,
        decimals: meta.decimals,
      }
    : null;
}

const scaled = (amount: string, decimals: number): bigint =>
  decimals <= SCALE
    ? BigInt(amount) * 10n ** BigInt(SCALE - decimals)
    : BigInt(amount) / 10n ** BigInt(decimals - SCALE);

const group = new Intl.NumberFormat("en-US");

/** "1,234.5"; at most `places` decimals, and a positive amount never shows as 0. */
export function pretty(amount: string, places = 6): string {
  const [whole = "0", fraction = ""] = amount.split(".");
  const cut = fraction.slice(0, places).replace(/0+$/, "");
  if (/^0*$/.test(whole) && cut === "" && /[1-9]/.test(fraction)) {
    return `<0.${"0".repeat(places - 1)}1`;
  }
  return `${group.format(BigInt(whole))}${cut ? `.${cut}` : ""}`;
}

export interface Total extends Coin {
  readonly amount: string;
}

/** What the agents spent in a window, per coin: mainnet first, then the dollar asset. */
export function totals(agents: readonly Agent[], window: "hour" | "day" | "days30"): Total[] {
  const sums = new Map<string, { coin: Coin; sum: bigint }>();
  for (const b of agents.flatMap((a) => a.budgets)) {
    const coin = coinOf(b.chain, b.asset);
    if (!coin || BigInt(b[window]) === 0n) continue;
    const before = sums.get(coin.key)?.sum ?? 0n;
    sums.set(coin.key, { coin, sum: before + scaled(b[window], coin.decimals) });
  }
  return [...sums.values()]
    .sort(
      (a, b) =>
        Number(a.coin.testnet) - Number(b.coin.testnet) ||
        Number(b.coin.dollar) - Number(a.coin.dollar) ||
        a.coin.symbol.localeCompare(b.coin.symbol),
    )
    .map(({ coin, sum }) => ({ ...coin, amount: fromBaseUnits(sum.toString(), SCALE) }));
}

/** Whether something was spent today that no total can include. */
export const hasUnknownAsset = (agents: readonly Agent[]): boolean =>
  agents.some((a) => a.budgets.some((b) => b.day !== "0" && !coinOf(b.chain, b.asset)));

/** One coin's spending over the last `count` UTC days, a day without a payment as zero. */
export function byDay(
  spending: readonly DaySpending[],
  now: number,
  count = 30,
): { coin: Coin; days: { label: string; value: number }[] }[] {
  const coins = new Map<string, { coin: Coin; days: Map<string, bigint> }>();
  const first = new Date(now - (count - 1) * 86_400_000).toISOString().slice(0, 10);
  for (const s of spending) {
    const coin = coinOf(s.chain, s.asset);
    if (!coin || s.day < first) continue;
    const entry = coins.get(coin.key) ?? { coin, days: new Map<string, bigint>() };
    entry.days.set(s.day, (entry.days.get(s.day) ?? 0n) + scaled(s.amount, coin.decimals));
    coins.set(coin.key, entry);
  }
  return [...coins.values()]
    .sort(
      (a, b) =>
        Number(a.coin.testnet) - Number(b.coin.testnet) ||
        Number(b.coin.dollar) - Number(a.coin.dollar),
    )
    .map(({ coin, days }) => ({
      coin,
      days: Array.from({ length: count }, (_, i) => {
        const label = new Date(now - (count - 1 - i) * 86_400_000).toISOString().slice(0, 10);
        return { label, value: Number(fromBaseUnits((days.get(label) ?? 0n).toString(), SCALE)) };
      }),
    }));
}

/** The share of a limit that is used, in whole percent, rounded down; null: no limit. */
export function used(spent: string, limit: string | null): number | null {
  if (limit === null) return null;
  const cap = BigInt(limit);
  if (cap === 0n) return 100;
  return Number((BigInt(spent) * 100n) / cap);
}

/** From when a limit counts as near, when the owner set no share of their own. */
export const NEAR_PERCENT = 80;

/** The window whose limit is nearest, once it is near. */
export function nearLimit(b: Budget): { window: "hour" | "day"; percent: number } | null {
  const from = b.alertAtPercent ?? NEAR_PERCENT;
  const windows = [
    { window: "day" as const, percent: used(b.day, b.perDay) },
    { window: "hour" as const, percent: used(b.hour, b.perHour) },
  ].flatMap((w) => (w.percent !== null && w.percent >= from ? [{ ...w, percent: w.percent }] : []));
  return windows.sort((x, y) => y.percent - x.percent)[0] ?? null;
}

export const hasLimit = (b: Budget): boolean =>
  b.perTx !== null || b.perHour !== null || b.perDay !== null;
