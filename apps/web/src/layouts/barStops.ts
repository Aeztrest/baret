import { type RefObject, useEffect, useState, useSyncExternalStore } from "react";

/**
 * The sections of the open page, for the header. A long page shows its own row of sections;
 * when that row has scrolled away, the bar carries it as a second floor. The page writes here,
 * the bar reads.
 */
export interface Stop {
  readonly id: string;
  readonly title: string;
}
interface BarStops {
  readonly stops: readonly Stop[];
  readonly label: string;
  readonly current: string;
  readonly shown: boolean;
}

const NONE: BarStops = { stops: [], label: "", current: "", shown: false };
let state = NONE;
const listeners = new Set<() => void>();

function set(next: BarStops): void {
  state = next;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useBarStops(): BarStops {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => NONE,
  );
}

/** Gives the page's sections to the bar. `row` is the page's own row of them. */
export function useProvideStops(
  stops: readonly Stop[],
  label: string,
  current: string,
  row: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    set({ ...state, stops, label, current });
  }, [stops, label, current]);

  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const seen = new IntersectionObserver(
      ([entry]) => {
        if (entry)
          set({ ...state, shown: !entry.isIntersecting && entry.boundingClientRect.top < 68 });
      },
      { rootMargin: "-68px 0px 0px 0px" },
    );
    seen.observe(el);
    return () => {
      seen.disconnect();
      set(NONE);
    };
  }, [row]);
}

/** The section being read: the last one whose top has passed under the header. */
export function useCurrentStop(stops: readonly Stop[]): string {
  const first = stops[0]?.id ?? "";
  const [current, setCurrent] = useState(first);
  useEffect(() => {
    const onScroll = () => {
      const passed = stops.filter(({ id }) => {
        const top = document.getElementById(id)?.getBoundingClientRect().top;
        return top !== undefined && top < 160;
      });
      const atEnd =
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      setCurrent((atEnd ? stops.at(-1) : passed.at(-1))?.id ?? first);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [stops, first]);
  return current;
}
