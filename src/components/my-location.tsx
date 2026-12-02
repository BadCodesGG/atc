"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Airport } from "@/lib/airports";
import { typeName } from "@/lib/flight-names";
import { formatAltitude } from "@/lib/journey-view";
import {
  accuracyMiles,
  fixAge,
  formatMiles,
  groupOf,
  isRoughFix,
  type Overhead,
  type Position,
  RADII_MI,
  type RadiusMi,
  widerRadius,
  widerThanCircle,
} from "@/lib/my-location";
import type { TrackedAircraft } from "@/lib/tracker";
import { MAIN, PANE, SheetBody, SheetHead } from "./sheet";

/**
 * My location (CONTEXT.md): the button on the map that asks the browser for the reader's position (only when
 * pressed), the dot that follows the reader from then until Overhead closes (one-sheet grill, 7), and Overhead, the
 * airborne aircraft around it. The position is held in memory only: never in storage, the address or a share link.
 */

export type Fix = Position & { accuracyM: number };
export type LocationState =
  | { kind: "off" }
  | { kind: "asking" }
  | { kind: "denied" }
  | { kind: "failed"; timedOut: boolean }
  /** A fix, when it came (ms), and whether the signal has since been lost (the last fix is kept). */
  | { kind: "on"; fix: Fix; at: number; lost: boolean };

/** How long the first fix may take before Overhead says the device did not answer. */
const FIRST_FIX_MS = 15_000;

/**
 * The reader's position, from the press until stop(): watched, so the dot follows them, and nothing stored. The
 * first fix calls onFirst (the map flies there); later ones only move the dot.
 */
export function useMyLocation(onFirst: (fix: Fix) => void) {
  const [state, setState] = useState<LocationState>({ kind: "off" });
  const latest = useRef(onFirst);
  // Before any effect or callback of this render can run, so a fix never reaches the onFirst of an earlier render.
  useLayoutEffect(() => {
    latest.current = onFirst;
  });
  const watchRef = useRef<number | null>(null);
  const timerRef = useRef(0);
  const haveFix = useRef(false);
  /** Stops the watch and the first fix's timeout: the one teardown, for stop, a failure and unmount alike. */
  const release = useCallback(() => {
    if (watchRef.current !== null) navigator.geolocation.clearWatch(watchRef.current);
    watchRef.current = null;
    window.clearTimeout(timerRef.current);
    timerRef.current = 0;
  }, []);
  const stop = useCallback(() => {
    release();
    haveFix.current = false;
    setState({ kind: "off" });
  }, [release]);
  const ask = useCallback(() => {
    if (watchRef.current !== null) return;
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setState({ kind: "failed", timedOut: false });
      return;
    }
    haveFix.current = false;
    setState({ kind: "asking" });
    const end = (next: LocationState) => {
      release();
      setState(next);
    };
    timerRef.current = window.setTimeout(() => {
      if (!haveFix.current) end({ kind: "failed", timedOut: true });
    }, FIRST_FIX_MS);
    watchRef.current = navigator.geolocation.watchPosition(
      (p) => {
        const fix = { latitude: p.coords.latitude, longitude: p.coords.longitude, accuracyM: p.coords.accuracy };
        const first = !haveFix.current;
        haveFix.current = true;
        window.clearTimeout(timerRef.current);
        setState({ kind: "on", fix, at: Date.now(), lost: false });
        if (first) latest.current(fix);
      },
      (e) => {
        // After a fix, a failure is a lost signal: the last fix stays, greyed, with its age.
        if (haveFix.current) setState((s) => (s.kind === "on" ? { ...s, lost: true } : s));
        else end(e.code === e.PERMISSION_DENIED ? { kind: "denied" } : { kind: "failed", timedOut: e.code === e.TIMEOUT });
      },
      // The browser's default accuracy: Overhead's circle is miles wide, and a rough fix says so (no GPS asked for).
      { maximumAge: 10_000 },
    );
  }, [release]);
  useEffect(() => release, [release]);
  return { state, ask, stop };
}

const RAISED = "shadow-[0_2px_8px_rgba(20,20,20,0.12),0_0_0_1px_var(--color-hairline)]";

/** The 44px button on the map, above the Sheet; pressed again, it brings the map back over the reader. */
export function MyLocationButton({ state, hidden, height, onTap }: { state: LocationState; /** The docked panel is hidden: the button moves to the edge. */ hidden: boolean; /** Where the phone's Sheet stands: the button stands above it. */ height: string; onTap: () => void }) {
  const on = state.kind === "on";
  return (
    <button
      type="button"
      data-my-location
      data-panel-hidden={hidden || undefined}
      data-height={height}
      aria-label="My location"
      title="My location"
      aria-pressed={on}
      aria-busy={state.kind === "asking" || undefined}
      onClick={onTap}
      className={`my-location flex size-[44px] items-center justify-center rounded-full bg-surface ${on ? "text-here" : "text-ink-2"} ${RAISED}`}
    >
      <svg aria-hidden viewBox="0 0 24 24" className={`size-[22px] ${state.kind === "asking" ? "animate-pulse motion-reduce:animate-none" : ""}`} fill="none" stroke="currentColor" strokeWidth="1.8">
        <circle cx="12" cy="12" r="6" />
        <circle cx="12" cy="12" r="2" fill="currentColor" />
        <path d="M12 2v4M12 18v4M2 12h4M18 12h4" />
      </svg>
    </button>
  );
}

/** "Back to <airport>", "Back to <flight>": where the reader was before My location, on the map beside the button. */
export function BackFromHere({ label, height, onBack }: { label: string; height: string; onBack: () => void }) {
  return (
    <button type="button" data-back-from-here data-height={height} onClick={onBack} className={`back-from-here min-h-[52px] rounded-full bg-surface px-5 text-base font-semibold text-ink ${RAISED}`}>
      {label}
    </button>
  );
}

export type Aircraft = TrackedAircraft & Position & { shown?: boolean };

const ROW = "flex min-h-[60px] w-full items-center justify-between gap-3 rounded-[14px] bg-well px-3.5 py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2";
const SECOND = "flex min-h-[48px] flex-1 items-center justify-center rounded-full bg-well px-4 text-base font-semibold text-ink";

/** What the aircraft is: its group, then its plain type where known ("Helicopter, Bell 407"; "Aircraft" alone with neither). */
export function kindOf(a: Pick<Aircraft, "typeCode" | "category" | "military" | "callsign">): string {
  const group = groupOf(a);
  const type = typeName(a.typeCode);
  return type && group !== "Aircraft" ? `${group}, ${type}` : group;
}

/** The Sheet's title row for Overhead: what it is, and how many are in the air within the circle or what stops it. */
export function overheadHeading(state: LocationState, count: number, radius: RadiusMi, now: number): { title: string; sub: string } {
  switch (state.kind) {
    case "off":
    case "asking":
      return { title: "My location", sub: "Asking for your location" };
    case "denied":
      return { title: "Location is off", sub: "This site may not read it" };
    case "failed":
      return { title: "No location yet", sub: state.timedOut ? "Your device did not answer in time" : "Your device could not find it" };
    case "on":
      if (state.lost) return { title: "Overhead", sub: `Location from ${fixAge(now - state.at)}` };
      if (isRoughFix(state.fix.accuracyM)) {
        const miles = accuracyMiles(state.fix.accuracyM);
        return { title: "Overhead", sub: `Rough location, within about ${miles} ${miles === 1 ? "mile" : "miles"}` };
      }
      return { title: "Overhead", sub: count ? `${count} in the air, nearest first` : `Nothing within ${radius} miles` };
  }
}

/** The one line under the list: what the distances are, by state (one-sheet grill, 15). */
export function overheadNote(state: LocationState, count: number, delayS: number): string | null {
  if (state.kind !== "on") return null;
  if (state.lost) return "Signal lost. The list still updates around your last position.";
  if (isRoughFix(state.fix.accuracyM)) return "Distances are approximate. Turn on precise location for this site to see exact ones.";
  if (!count) return "Only aircraft broadcasting a position show.";
  return `Distances are where the map shows each aircraft, ${delayS} seconds behind now. Only aircraft broadcasting a position show.`;
}

export interface OverheadProps {
  state: LocationState;
  /** The airborne aircraft within the circle, nearest first, the filters' hidden ones left out. */
  list: readonly Overhead<Aircraft>[];
  /** The nearest airborne aircraft known, for the empty state. */
  nearest: Overhead<Aircraft> | null;
  /** How many in the circle the filters hide. */
  hidden: number;
  /** The airport nearest the reader within the circle, to open. */
  airport: Overhead<Airport> | null;
  radius: RadiusMi;
  /** The map's playback delay, seconds. */
  delayS: number;
  /** Whether the dot is on screen; when it is not, a button brings the map back over it. */
  inView: boolean;
  onRecenter: () => void;
  now: number;
  onRadius: (r: RadiusMi) => void;
  onRetry: () => void;
  onSearch: () => void;
  onShowAll: () => void;
  onAirport: (code: Airport["code"]) => void;
  onPick: (a: Aircraft) => void;
  onClose: () => void;
}

/** Overhead in the Sheet: its title row (the circle's radius, Close) and what is under it. */
export function OverheadPane(props: OverheadProps) {
  const { state, list, radius, now, onRadius, onClose } = props;
  const { title, sub } = overheadHeading(state, list.length, radius, now);
  return (
    <section aria-label="Overhead" data-overhead={state.kind === "on" ? (state.lost ? "lost" : "on") : state.kind} className={PANE}>
      <SheetHead title={title} sub={sub} onClose={onClose}>
        {state.kind === "on" && (
          <select aria-label="Within" data-radius-select value={radius} onChange={(e) => onRadius(Number(e.target.value) as RadiusMi)} className="h-[44px] rounded-[14px] bg-well px-2.5 text-base text-ink">
            {RADII_MI.map((r) => (
              <option key={r} value={r}>
                {r} mi
              </option>
            ))}
          </select>
        )}
      </SheetHead>
      <SheetBody>
        <OverheadContent {...props} />
      </SheetBody>
    </section>
  );
}

function Row({ o, nearest, approx, onPick }: { o: Overhead<Aircraft>; nearest?: boolean; approx: boolean; onPick: (a: Aircraft) => void }) {
  const a = o.item;
  return (
    <button type="button" data-row={a.id} onClick={() => onPick(a)} className={ROW}>
      <span className="min-w-0">
        <span className="block truncate text-base font-bold text-ink">{a.callsign ?? a.id.toUpperCase()}</span>
        <span className="block truncate text-sm text-muted">{nearest ? `Nearest known, ${groupOf(a)}` : kindOf(a)}</span>
      </span>
      <span className="shrink-0 text-right tabular-nums">
        <span data-distance={o.distanceM} className="block text-base font-semibold text-ink">
          {approx ? "about " : ""}
          {formatMiles(o.distanceM)} {o.point}
        </span>
        <span className="block text-sm text-muted">{formatAltitude({ onGround: a.onGround, altitudeFt: a.altitudeFt })}</span>
      </span>
    </button>
  );
}

/** Under the title row: the state's words and actions, or the list with its notes. */
export function OverheadContent({ state, list, nearest, hidden, airport, radius, delayS, inView, onRecenter, onRadius, onRetry, onSearch, onShowAll, onAirport, onPick }: OverheadProps) {
  const MSG = "text-[15px] leading-[22px] text-muted";
  if (state.kind === "off" || state.kind === "asking") return <p className={MSG}>Waiting for your browser to share where you are. ATC never saves or shares it.</p>;
  if (state.kind === "denied")
    return (
      <>
        <p data-location-denied className={MSG}>
          To allow it, tap or click the icon at the left of the address bar (often a lock) and turn on Location for this site, or allow it in your browser&apos;s site settings. Or search for an airport near you. ATC never saves or shares where you are.
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onSearch} className={`${MAIN} min-h-[48px] flex-1`}>
            Search instead
          </button>
        </div>
      </>
    );
  if (state.kind === "failed")
    return (
      <>
        <p data-location-failed className={MSG}>
          Location may be turned off on this device, or the signal is weak. The map has not moved.
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onRetry} className={`${MAIN} min-h-[48px] flex-1`}>
            Try again
          </button>
          <button type="button" onClick={onSearch} className={SECOND}>
            Search
          </button>
        </div>
      </>
    );
  const approx = isRoughFix(state.fix.accuracyM);
  const wider = widerRadius(radius);
  const note = overheadNote(state, list.length, delayS);
  return (
    <>
      {hidden > 0 && (
        <div data-filters-hide className="flex items-center justify-between text-[15px] text-muted">
          <span>Filters hide {hidden} aircraft</span>
          <button type="button" onClick={onShowAll} className="min-h-[44px] font-semibold underline underline-offset-2">
            Show all
          </button>
        </div>
      )}
      {!inView && (
        <button type="button" data-back-to-me onClick={onRecenter} className={SECOND}>
          Back to my location
        </button>
      )}
      {approx && widerThanCircle(state.fix.accuracyM, radius) && (
        <p data-rough-wide className={MSG}>
          Your location is rougher than the circle, so this list may be wrong.
        </p>
      )}
      {list.length ? (
        <ul data-overhead-list aria-label="Aircraft overhead" className="flex flex-col gap-2">
          {list.map((o) => (
            <li key={o.item.id}>
              <Row o={o} approx={approx} onPick={onPick} />
            </li>
          ))}
        </ul>
      ) : (
        <div data-overhead-empty className="flex flex-col gap-2">
          {nearest && <Row o={nearest} nearest approx={approx} onPick={onPick} />}
        </div>
      )}
      {note && (
        <p data-overhead-note className="text-[13px] leading-[18px] text-muted">
          {note}
        </p>
      )}
      {(!list.length && wider) || airport ? (
        <div className="flex flex-wrap gap-2">
          {!list.length && wider && (
            <button type="button" data-widen onClick={() => onRadius(wider)} className={`${MAIN} min-h-[48px] flex-1`}>
              Widen to {wider} miles
            </button>
          )}
          {airport && (
            <button type="button" data-open-airport onClick={() => onAirport(airport.item.code)} className={SECOND}>
              Open {airport.item.code.toUpperCase()}, {formatMiles(airport.distanceM)} {airport.point}
            </button>
          )}
        </div>
      ) : null}
    </>
  );
}
