import { useCallback, useEffect, useState } from "react";
import { nextRadarRead, parseRadarIndex, RADAR_INDEX_URL, radarAge, type RadarFrame } from "@/lib/radar";

/** The weather radar layer's switch and the frame it draws. Nothing is asked of RainViewer until the reader turns the layer on. */
export interface RadarControl {
  /** Whether the reader has the layer on: the menu's switch shows this, the service down or not. */
  on: boolean;
  /** `unavailable` only while there is no frame to show: a late read after one keeps the last. */
  status: "off" | "loading" | "ready" | "unavailable";
  /** The frame to draw; null while off, loading or unavailable. */
  frame: RadarFrame | null;
  /** How old that frame is, "6 min ago", kept current; null with no frame. */
  age: string | null;
  /** On or off, for real: with the service down the app retries on its own, never the reader (owner, 2026-12-02). */
  toggle: () => void;
}

export function useRadar(): RadarControl {
  const [on, setOn] = useState(false);
  const [frame, setFrame] = useState<RadarFrame | null>(null);
  const [failed, setFailed] = useState(false);
  // The clock the age is read against: moved on every half minute while the layer is on.
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!on) return;
    const ctl = new AbortController();
    let timer = 0;
    /** When the next read is due (ms since the epoch); a hidden page waits for its return, and reads then only if it is past. */
    let due = 0;
    let have = false;
    let failures = 0;
    let reading = false;
    // Reads the index, and again after nextRadarRead(): a failure keeps the frame it already has, and backs off.
    const read = async () => {
      timer = 0;
      reading = true;
      try {
        const res = await fetch(RADAR_INDEX_URL, { signal: ctl.signal });
        if (!res.ok) throw new Error(`radar index ${res.status}`);
        const next = parseRadarIndex(await res.json(), Date.now() / 1000);
        if (!next) throw new Error("no current radar frame");
        setFrame(next);
        setNow(Date.now());
        setFailed(false);
        have = true;
        failures = 0;
      } catch {
        if (ctl.signal.aborted) return;
        failures++;
        if (!have) setFailed(true);
      } finally {
        reading = false;
      }
      due = Date.now() + nextRadarRead(have, failures);
      schedule();
    };
    /** Sets the timer for the read due, while the page shows; hidden, nothing is asked of the service. */
    const schedule = () => {
      window.clearTimeout(timer);
      timer = 0;
      if (document.hidden || ctl.signal.aborted) return;
      timer = window.setTimeout(() => void read(), Math.max(0, due - Date.now()));
    };
    const onVisibility = () => {
      // A read in flight schedules its own next; back in view, the one due is set again (at once only if it is past).
      if (due && !reading) schedule();
    };
    document.addEventListener("visibilitychange", onVisibility);
    void read();
    const tick = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      window.clearInterval(tick);
      document.removeEventListener("visibilitychange", onVisibility);
      ctl.abort();
      window.clearTimeout(timer);
    };
  }, [on]);

  const toggle = useCallback(() => {
    // Off clears what was read, so turning it back on starts from the current weather.
    setOn((was) => !was);
    setFrame(null);
    setFailed(false);
  }, []);

  return { on, status: !on ? "off" : frame ? "ready" : failed ? "unavailable" : "loading", frame: on ? frame : null, age: on && frame ? radarAge(frame.time, now / 1000) : null, toggle };
}
