import { useSyncExternalStore } from "react";

import { readerTimeZone } from "@/lib/clock";

const MINUTE_MS = 60_000;

/** Wakes the page just after each minute turns, when the clock's reading changes. */
function subscribe(changed: () => void): () => void {
  let timer = 0;
  const tick = () => {
    changed();
    next();
  };
  const next = () => {
    timer = window.setTimeout(tick, MINUTE_MS - (Date.now() % MINUTE_MS) + 50);
  };
  next();
  return () => window.clearTimeout(timer);
}

let last: { nowMs: number; timeZone: string } | null = null;
/** The minute it is and the device's zone, the same object all minute so React sees no change between. */
function snapshot(): { nowMs: number; timeZone: string } {
  const nowMs = Date.now() - (Date.now() % MINUTE_MS);
  if (!last || last.nowMs !== nowMs) last = { nowMs, timeZone: readerTimeZone() };
  return last;
}

/** The reader's own clock, to the minute: the time now and the device's zone. Null on the server, which has neither. */
export function useReaderClock(): { nowMs: number; timeZone: string } | null {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}
