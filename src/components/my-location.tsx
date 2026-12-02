"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { classify } from "@/lib/aircraft-class";
import { typeName } from "@/lib/flight-names";
import { formatAltitude } from "@/lib/journey-view";
import { type DistanceUnit, DEFAULT_RADIUS_MI, formatDistance, formatRadius, isRoughFix, type Overhead, overhead, type Position, RADII_MI, type RadiusMi } from "@/lib/my-location";
import type { TrackedAircraft } from "@/lib/tracker";
import { PANE, SheetBody, SheetHead } from "./sheet";

/**
 * My location (CONTEXT.md): the button above the Sheet that asks the browser for the viewer's position (only when
 * tapped, one read, no watch), and the Overhead list of the aircraft around it. The position is held in this
 * component's memory and the map's, never written to storage, the address, the map hash or a share link.
 */

export type Fix = Position & { accuracyM: number };
export type LocationState = { kind: "off" } | { kind: "asking" } | { kind: "denied" } | { kind: "failed"; timedOut: boolean } | { kind: "on"; fix: Fix };

const TIMEOUT_MS = 15_000;

/** One read of the position, on request; nothing is stored. */
export function useMyLocation(onFix: (fix: Fix) => void) {
  const [state, setState] = useState<LocationState>({ kind: "off" });
  const latest = useRef(onFix);
  useEffect(() => {
    latest.current = onFix;
  });
  const ask = useCallback(() => {
    if (!("geolocation" in navigator)) {
      setState({ kind: "failed", timedOut: false });
      return;
    }
    setState({ kind: "asking" });
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const fix = {
          latitude: p.coords.latitude,
          longitude: p.coords.longitude,
          accuracyM: p.coords.accuracy,
        };
        setState({ kind: "on", fix });
        latest.current(fix);
      },
      (e) => setState(e.code === e.PERMISSION_DENIED ? { kind: "denied" } : { kind: "failed", timedOut: e.code === e.TIMEOUT }),
      { enableHighAccuracy: false, timeout: TIMEOUT_MS, maximumAge: 60_000 },
    );
  }, []);
  const stop = useCallback(() => setState({ kind: "off" }), []);
  return { state, ask, stop };
}

const RAISED = "shadow-[0_2px_8px_rgba(20,20,20,0.12),0_0_0_1px_var(--color-hairline)]";

/** The 44px button above the Sheet. */
export function MyLocationButton({ state, hidden, onTap }: { state: LocationState; /** The panel is hidden: the button moves to the edge. */ hidden: boolean; onTap: () => void }) {
  const on = state.kind === "on";
  return (
    <button
      type="button"
      data-my-location
      data-panel-hidden={hidden || undefined}
      aria-label="My location"
      title="My location"
      aria-pressed={on}
      aria-busy={state.kind === "asking" || undefined}
      onClick={onTap}
      className={`my-location flex size-[44px] items-center justify-center rounded-full bg-surface ${on ? "text-here" : "text-ink-2"} ${RAISED}`}
    >
      <svg aria-hidden viewBox="0 0 16 16" className={`size-4 ${state.kind === "asking" ? "animate-pulse" : ""}`}>
        <path d="M14 2 2 7l5 2 2 5z" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

export type Aircraft = TrackedAircraft & Position;

const ROW = "flex min-h-[56px] w-full items-center gap-3 rounded-xl px-3 py-1.5 text-left hover:bg-selected focus-visible:outline-2 focus-visible:outline-offset-2";

/** What the aircraft is, as the app already marks it: helicopters and military said so. */
function kindOf(a: Aircraft): string {
  const type = typeName(a.typeCode) ?? a.typeCode ?? "Unknown type";
  const marks = [classify(a.typeCode, a.category, a.military).model === "heli" ? "Helicopter" : null, a.military ? "Military" : null].filter(Boolean);
  return marks.length ? `${type} · ${marks.join(" · ")}` : type;
}

/** The Overhead list: the aircraft within the radius, nearest first, and its states. */
export function OverheadPane({
  state,
  aircraft,
  unit = "mi",
  inView,
  onRetry,
  onBack,
  onPick,
  onClose,
}: {
  state: LocationState;
  aircraft: readonly Aircraft[];
  unit?: DistanceUnit;
  /** Whether the dot is on screen; when it is not, a button brings it back. */
  inView: boolean;
  onRetry: () => void;
  onBack: () => void;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const [radius, setRadius] = useState<RadiusMi>(DEFAULT_RADIUS_MI);
  const fix = state.kind === "on" ? state.fix : null;
  const list = fix ? overhead(fix, aircraft, radius) : [];
  const { title, sub } = overheadHeading(state, list.length, radius, unit);
  return (
    <section aria-label="Overhead" data-overhead={state.kind} className={PANE}>
      <SheetHead title={title} sub={sub} onClose={onClose} />
      <SheetBody>
        <OverheadContent state={state} list={list} radius={radius} onRadius={setRadius} unit={unit} inView={inView} onRetry={onRetry} onBack={onBack} onPick={onPick} />
      </SheetBody>
    </section>
  );
}

/** The Sheet's title row for Overhead: what it is, and how many are within the radius or what stops it. */
export function overheadHeading(state: LocationState, count: number, radius: RadiusMi, unit: DistanceUnit): { title: string; sub: string } {
  const title = state.kind === "on" ? "Overhead" : "My location";
  const sub =
    state.kind === "asking"
      ? "Asking for your location"
      : state.kind === "denied"
        ? "Location is off for this site"
        : state.kind === "failed"
          ? state.timedOut
            ? "Your location took too long"
            : "Your location is not available"
          : `${count} within ${formatRadius(radius, unit)}`;
  return { title, sub };
}

/** Under the title row: the state's words, or the radius, the rough-fix and lost notes and the list. */
export function OverheadContent({
  state,
  list,
  radius,
  onRadius,
  unit,
  inView,
  onRetry,
  onBack,
  onPick,
}: {
  state: LocationState;
  list: readonly Overhead<Aircraft>[];
  radius: RadiusMi;
  onRadius: (r: RadiusMi) => void;
  unit: DistanceUnit;
  inView: boolean;
  onRetry: () => void;
  onBack: () => void;
  onPick: (id: string) => void;
}) {
  const fix = state.kind === "on" ? state.fix : null;
  return (
    <>
      {state.kind === "asking" && <p className="px-3 py-2 text-[15px] text-note">Waiting for your browser to share where you are. It is used here only and never saved.</p>}
      {state.kind === "denied" && (
        <div data-location-denied className="flex flex-col gap-2 px-3 py-2 text-[15px] text-note">
          <p>To see what is overhead, allow location for this site: tap the icon beside the address, choose Location, then Allow, and try again.</p>
          <button type="button" onClick={onRetry} className="min-h-[44px] self-start rounded-full bg-accent px-4 font-semibold text-on-accent">
            Try again
          </button>
        </div>
      )}
      {state.kind === "failed" && (
        <div data-location-failed className="flex flex-col gap-2 px-3 py-2 text-[15px] text-note">
          <p>{state.timedOut ? "Your browser did not find your location in time." : "Your browser could not find your location."} Check location is on for this device.</p>
          <button type="button" onClick={onRetry} className="min-h-[44px] self-start rounded-full bg-accent px-4 font-semibold text-on-accent">
            Try again
          </button>
        </div>
      )}
      {fix && (
        <>
          <div role="radiogroup" aria-label="Radius" className="flex gap-1.5 px-1 pb-2">
            {RADII_MI.map((r) => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={r === radius}
                data-radius={r}
                onClick={() => onRadius(r)}
                className={`min-h-[44px] flex-1 rounded-full px-2 text-[14px] font-semibold ${r === radius ? "bg-accent text-on-accent" : "bg-chip text-chip-ink"}`}
              >
                {formatRadius(r, unit)}
              </button>
            ))}
          </div>
          {isRoughFix(fix.accuracyM) && (
            <p data-rough-fix className="px-3 pb-2 text-[14px] text-note">
              Rough location: accurate to about {formatDistance(fix.accuracyM, unit)}, so distances are rough too.
            </p>
          )}
          {!inView && (
            <button type="button" data-back-to-me onClick={onBack} className="mx-1 mb-2 min-h-[44px] rounded-full bg-chip px-4 text-[15px] font-semibold text-chip-ink">
              Back to my location
            </button>
          )}
          {list.length ? (
            <ul data-overhead-list aria-label="Aircraft overhead" className="flex flex-col gap-1.5">
              {list.map(({ item: a, distanceM, point }) => (
                <li key={a.id}>
                  <button type="button" data-row={a.id} onClick={() => onPick(a.id)} className={ROW}>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[15px] font-semibold text-ink">{a.callsign ?? a.id.toUpperCase()}</span>
                      <span className="truncate text-[13px] text-label">{kindOf(a)}</span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end tabular-nums">
                      <span className="text-[15px] font-semibold text-ink">
                        {formatDistance(distanceM, unit)} {point}
                      </span>
                      <span className="text-[13px] text-label">{formatAltitude(a)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p data-overhead-empty className="px-3 py-2 text-[15px] text-note">
              Nothing overhead within {formatRadius(radius, unit)} right now. Try a wider radius.
            </p>
          )}
        </>
      )}
    </>
  );
}
