import type { Store } from "@baret/store";

interface Log {
  info(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

const DAY_MS = 86_400_000;
/** After the start, so a deploy is not slowed by it. */
const FIRST_MS = 60_000;

/**
 * Keeps the check log inside the limits /privacy states (ADR-0037): a minute after the start,
 * then once a day. A run that fails is logged and tried again the next day.
 */
export function keepCheckLogShort(store: Pick<Store, "pruneCheckLog">, log: Log): () => void {
  const run = () =>
    store.pruneCheckLog().then(
      (pruned) => log.info(pruned, "check log pruned"),
      (err: unknown) => log.error({ err }, "check log not pruned"),
    );
  const first = setTimeout(run, FIRST_MS);
  const daily = setInterval(run, DAY_MS);
  first.unref();
  daily.unref();
  return () => {
    clearTimeout(first);
    clearInterval(daily);
  };
}
