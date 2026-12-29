import { useCallback, useEffect, useRef, useState } from "react";
import { loadOverview, type Overview } from "./api.js";

/** How often the dashboard asks again while its tab is in sight. */
export const LIVE_MS = 10_000;

export interface Live {
  /** The newest answer; kept, and said to be old, when a later one fails. */
  readonly data: Overview | null;
  readonly updatedAt: Date | null;
  /** The last try failed. */
  readonly failed: boolean;
  readonly paused: boolean;
  setPaused(paused: boolean): void;
  /** Asks now, also while paused: after the owner changed something. */
  refresh(): void;
}

/**
 * The account's overview, asked for again every LIVE_MS. A hidden tab asks nothing and asks
 * at once when it is seen again. One request at a time: a newer one drops the one before.
 */
export function useLive(onSignedOut: () => void): Live {
  const [data, setData] = useState<Overview | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [failed, setFailed] = useState(false);
  const [paused, setPaused] = useState(false);
  const running = useRef<AbortController | null>(null);

  const ask = useCallback(async () => {
    running.current?.abort();
    const mine = new AbortController();
    running.current = mine;
    const answer = await loadOverview(mine.signal);
    if (mine.signal.aborted) return;
    if (answer === "signedOut") {
      onSignedOut();
      return;
    }
    setFailed(answer === null);
    if (answer) {
      setData(answer);
      setUpdatedAt(new Date());
    }
  }, [onSignedOut]);

  useEffect(() => {
    if (paused) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let over = false;
    const turn = async () => {
      clearTimeout(timer);
      if (document.hidden) return;
      await ask();
      clearTimeout(timer);
      if (!over) timer = setTimeout(() => void turn(), LIVE_MS);
    };
    const seen = () => {
      if (!document.hidden) void turn();
    };
    document.addEventListener("visibilitychange", seen);
    void turn();
    return () => {
      over = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", seen);
      running.current?.abort();
    };
  }, [paused, ask]);

  return { data, updatedAt, failed, paused, setPaused, refresh: () => void ask() };
}
