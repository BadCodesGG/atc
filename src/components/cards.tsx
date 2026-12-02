import type { ReactNode } from "react";
import { type NasStatus, programsFor } from "@/lib/faa-status";
import { type EnRouteCamera, enRouteShortcut } from "@/lib/globe/en-route";
import { type JourneyView as JourneyViewData, PHASE_STATE } from "@/lib/journey-view";
import type { CameraMode } from "@/lib/scene/cameras";
import type { FlightCard as FlightCardData } from "@/lib/traffic-view";
import { CardPhoto } from "./card-photo";
import { STATE_BADGE, STATE_LABEL } from "./chrome";
import { CamerasButton, MAIN, PANE, SheetBody, SheetHead, useInSheet } from "./sheet";

/** The picked and the followed flight as the Sheet shows them, and the cameras. */

/** What the ETA is, for its title: an estimated time of arrival, from the distance left and the ground speed now. */
const ESTIMATE = "Estimated time of arrival, from the distance left and the ground speed now";
/** What the map's faint, dashed lines are: the flight card and the journey card say it under the facts, while one is drawn. */
export const ESTIMATES_NOTE = "Faint and dashed lines are estimates.";
/** The line that says a journey ends on the map, in the delay note's box. */
const END_LINE = "rounded-[14px] bg-well px-3 py-2 text-[13px] leading-[1.45] text-note";


/**
 * A journey's progress, in the route line's place: the two codes with the way between them, the flown
 * part solid up to the aircraft, and the distance flown and left under it; with a Landing line, that line under
 * them, which says the distance left in the straight figure's place. On the Journey card and on the flight card a
 * followed flight has in a Diorama alike, so neither is left with no distance to go.
 */
export function JourneyPanel({ journey }: { journey: JourneyViewData }) {
  const share = journey.share === null ? null : `${(Math.max(0, Math.min(1, journey.share)) * 100).toFixed(1)}%`;
  return (
    <>
      <div data-journey className="flex flex-col gap-1">
        <p className="flex min-w-0 items-center gap-2.5 text-base font-semibold tabular-nums">
          <span className={journey.from ? undefined : "text-muted"}>{journey.from ?? "?"}</span>
          <span aria-hidden className="relative h-[3px] min-w-0 flex-1 rounded-full bg-hairline">
            {share && <span className="absolute inset-y-0 left-0 rounded-full bg-ink" style={{ width: share }} />}
            {share && <span className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink shadow-[0_0_0_2.5px_var(--color-surface)]" style={{ left: share }} />}
          </span>
          <span className="sr-only">to</span>
          <span className={journey.to ? undefined : "text-muted"}>{journey.to ?? "?"}</span>
        </p>
        <p className="flex justify-between gap-3 text-xs text-muted tabular-nums">
          <span>{journey.flown} flown</span>
          {journey.toGo && <span>{journey.toGo} to go</span>}
        </p>
      </div>
      {/* Where it is landing, and how long and how far it has along the line drawn ahead of it. */}
      {journey.landing && (
        <p data-landing className="text-[13px] leading-[1.45]">
          {journey.landing}
        </p>
      )}
    </>
  );
}


/** The En-route view's cameras as the Journey card names them. */
const EN_ROUTE_LABELS: Record<EnRouteCamera, string> = { map: "Map", chase: "Chase", cockpit: "Cockpit", side: "Side", top: "Top" };

/**
 * The En-route view's camera switch on the Journey card: the flat map, or a 3D camera riding along with the flight.
 * Offered from the origin's Diorama (on the flight card there) until the destination's has the flight (`cameras`);
 * the keys 1 to 5 pick them too (enRouteKey), as each button's shortcut says. One row, a column a camera, each as
 * wide as its name. Focused, a button is ringed in the ink colour with a gap of the card's own colour, so the ring
 * reads round the pressed pill as round the others.
 */
function EnRouteSwitch({ camera, cameras, onChange }: { camera: EnRouteCamera; cameras: readonly EnRouteCamera[]; onChange: (camera: EnRouteCamera) => void }) {
  return (
    // The scroll margin: brought into view by the Cameras button, it stands clear of the body's fade and of a line above it that grows.
    <div role="group" aria-label="En-route camera" data-camera-switch className="grid scroll-mb-8 auto-cols-auto grid-flow-col rounded-full bg-well">
      {cameras.map((key) => (
        <button
          key={key}
          type="button"
          aria-pressed={key === camera}
          aria-keyshortcuts={enRouteShortcut(key)}
          title={`${EN_ROUTE_LABELS[key]} (${enRouteShortcut(key)})`}
          onClick={() => onChange(key)}
          className={`min-h-[44px] min-w-[44px] whitespace-nowrap rounded-full px-[6px] text-sm font-semibold outline-none focus-visible:relative focus-visible:z-10 focus-visible:shadow-[0_0_0_2px_var(--color-surface),0_0_0_4px_var(--color-ink)] @max-[23rem]/page:px-[2px] @max-[23rem]/page:text-[length:min(0.8125rem,4vw)] ${key === camera ? "bg-accent text-on-accent" : "bg-transparent text-ink-2"}`}
        >
          {EN_ROUTE_LABELS[key]}
        </button>
      ))}
    </div>
  );
}


/** What the FAA says is slowing this flight's airports, or that nothing is. Airport-wide, so it says so. */
function Delays({ here, status, direction, far }: { here: string; status: NasStatus | null | undefined; direction: FlightCardData["direction"]; far: string | null }) {
  if (status === undefined) return null;
  const line =
    "rounded-[14px] bg-well px-3 py-2 text-[13px] leading-[1.45] text-note";
  if (status === null) {
    const text = "FAA delay status is unavailable right now.";
    return (
      <p title={text} className={line}>
        {text}
      </p>
    );
  }
  const { programs, checked } = programsFor(status, here, direction, far);
  if (!programs.length) {
    const text = `No FAA delay programs at ${checked.join(" or ")} right now.`;
    return (
      <p data-delays title={text} className={line}>
        {text}
      </p>
    );
  }
  const text = programs.map((p) => `${p.airport} ${p.summary}${p.reason ? ` · ${p.reason}` : ""}`).join("; ");
  return (
    <ul data-delays aria-label="FAA delay programs" title={text} className={`${line} flex flex-col gap-1.5`}>
      {programs.map((p, i) => (
        <li key={i}>
          <strong className="font-semibold text-ink">{p.airport}</strong> {p.summary}
          {p.reason ? <span className="text-muted"> · {p.reason}</span> : null}
        </li>
      ))}
    </ul>
  );
}


const CAMERA_OPTIONS: { key: CameraMode; label: string; unavailable: string }[] = [
  { key: "orbit", label: "Orbit", unavailable: "" },
  { key: "tower", label: "Tower", unavailable: "This airport's map has no tower" },
  { key: "drone", label: "Drone", unavailable: "Select a flight first" },
  { key: "approach", label: "Approach", unavailable: "Select a flight arriving on a runway" },
];

export interface CameraProps {
  camera: CameraMode;
  available: CameraMode[];
  onChange: (camera: CameraMode) => void;
}

/** Where the Diorama's camera looks from: the orbit, the tower, a drone over the flight or its approach. */
export function CameraSwitch({ camera, available, onChange }: CameraProps) {
  return (
    // The scroll margin: brought into view by the Cameras button, it stands clear of the body's fade and of a line above it that grows.
    <div role="group" aria-label="Camera" data-camera-switch className="grid scroll-mb-8 auto-cols-auto grid-flow-col rounded-full bg-well">
      {CAMERA_OPTIONS.map(({ key, label, unavailable }) => {
        const off = !available.includes(key);
        return (
          <button
            key={key}
            type="button"
            aria-pressed={key === camera}
            disabled={off}
            title={off ? unavailable : undefined}
            onClick={() => onChange(key)}
            className={`min-h-[44px] min-w-[44px] rounded-full px-[6px] text-sm font-semibold disabled:cursor-not-allowed disabled:text-muted disabled:opacity-70 @max-[23rem]/page:px-[2px] @max-[23rem]/page:text-[length:min(0.8125rem,4vw)] ${key === camera ? "bg-accent text-on-accent" : "bg-transparent text-ink-2"}`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

const WELL = "flex min-w-0 flex-auto flex-col gap-0.5 rounded-[14px] bg-well px-[10px] py-2";

/** A card's key figures. */
function Facts({ facts, climb, gate }: { facts: [string, string][]; climb?: FlightCardData["climb"]; gate?: [string, string] | null }) {
  return (
    <dl className="flex flex-wrap gap-2">
      {facts.map(([label, value]) => (
        <div key={label} title={label === "ETA" ? ESTIMATE : undefined} className={WELL}>
          <dt className="text-[13px] text-muted">{label}</dt>
          <dd className="whitespace-nowrap text-base font-semibold tabular-nums">{value}</dd>
          {/* Under the height, whether it is climbing or descending. */}
          {label === "Altitude" && climb && (
            <dd data-climb className="whitespace-nowrap text-xs text-muted tabular-nums">
              {/* The arrows are read out as words. */}
              <span aria-hidden>{climb.shown}</span>
              <span className="sr-only">{climb.said}</span>
            </dd>
          )}
        </div>
      ))}
      {gate && (
        <div className={WELL}>
          <dt className="text-[13px] text-muted">{gate[0]}</dt>
          <dd data-gate className="whitespace-nowrap text-base font-semibold tabular-nums">
            {gate[1]}
          </dd>
        </div>
      )}
    </dl>
  );
}

/** Follow, or Stop once it is followed: the card's main button, at every height. */
function FollowButton({ following, unavailable = false, onFollow }: { following: boolean; unavailable?: boolean; onFollow: (follow: boolean) => void }) {
  return (
    <button type="button" data-follow={following ? "on" : "off"} aria-label={following ? "Stop following this flight" : "Follow this flight"} disabled={unavailable} onClick={() => onFollow(!following)} className={MAIN}>
      {following ? "Stop" : "Follow"}
    </button>
  );
}

const BADGE = "w-fit rounded-full px-2.5 py-1 text-xs font-semibold";

interface FlightCardProps {
  card: FlightCardData;
  /** The published procedure its drawn approach or climb-out follows, cited: "Approach: ILS RWY 8L, from FAA CIFP cycle 2610". */
  procedure?: string | null;
  /** The card's flight followed gate to gate: the route line becomes the journey's progress. */
  journey?: JourneyViewData | null;
  /** The En-route view's camera switch, while the journey's flight is still in the origin's Diorama or fading out of it: a 3D camera picked here takes over once the flight leaves it. */
  enRoute?: { camera: EnRouteCamera; cameras: readonly EnRouteCamera[]; onChange: (camera: EnRouteCamera) => void } | null;
  /** Lower-case code of the airport on screen. */
  here: string;
  /** The FAA's delay programs: undefined while loading, null when the feed failed. */
  status: NasStatus | null | undefined;
  following: boolean;
  onFollow: (follow: boolean) => void;
  /** Lets go of the flight; a followed one is stopped instead. */
  onClose?: () => void;
  /** On the world map, what the flight is doing (the journey's phases) in the badge's place, and a quiet line under the facts. */
  phase?: string;
  note?: string | null;
  /** The flight cannot be followed (on the map, one that has left the feed): the button is dimmed and does nothing. */
  unavailable?: boolean;
  /** The Diorama's cameras. */
  children?: ReactNode;
}

/** The picked flight, in the Diorama or on the World map: its title row, and under it the key facts first. */
export function FlightCard({ card, procedure = null, here, status, following, onFollow, onClose, journey = null, enRoute = null, phase, note = null, unavailable = false, children }: FlightCardProps) {
  const { height, docked, settle } = useInSheet();
  const { route, direction, gate } = card;
  const far = route ? (direction === "outbound" ? route.destination : route.origin) : null;
  const gateLabel = gate ? (gate.left ? `Left ${gate.kind}` : gate.kind === "gate" ? "Gate" : "Stand") : "";
  // Parked at a gate, the badge already says "At gate" and the gate fact says which one.
  const headline = card.state === "parked" && gate && !gate.left ? null : card.headline;
  const farCity = route ? (direction === "outbound" ? `to ${route.destination.city}` : `from ${route.origin.city}`) : "";
  // On a journey the estimated time of arrival takes the heading's place, once there is one.
  const facts: [string, string][] = [
    ["Speed", card.speed],
    journey?.arrival ? ["ETA", journey.arrival] : ["Heading", card.heading],
    ["Altitude", card.altitude],
  ];
  // Tucked, the title row says what the aircraft is; higher, the card's top does, under its photo.
  const tucked = height === "tucked" && !docked;
  return (
    <section data-flight-card aria-label={`Selected flight ${card.callsign}`} className={PANE}>
      <SheetHead title={card.callsign} sub={tucked ? <span data-aircraft-sub>{card.aircraft}</span> : null} onClose={following ? undefined : onClose}>
        {following && tucked && <CamerasButton onPress={() => settle("half")} />}
        <FollowButton following={following} unavailable={unavailable} onFollow={onFollow} />
      </SheetHead>
      <SheetBody>
        <CardPhoto key={card.id} hex={card.id} />
        <AircraftLines aircraft={card.aircraft} airline={card.airline} registration={card.registration ?? null} />
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className={`${BADGE} ${STATE_BADGE[card.state]}`}>{phase ?? STATE_LABEL[card.state]}</span>
          {headline && <span className="text-base font-semibold">{headline}</span>}
        </p>
        <Facts facts={facts} climb={card.climb} gate={gate ? [gateLabel, gate.ref] : null} />
        {enRoute && <EnRouteSwitch camera={enRoute.camera} cameras={enRoute.cameras} onChange={enRoute.onChange} />}
        {journey ? (
          <JourneyPanel journey={journey} />
        ) : (
          route && (
            <p data-route className="flex min-w-0 items-baseline gap-2 text-base font-semibold tabular-nums">
              <span>{route.origin.code}</span>
              <span aria-hidden className="text-muted">
                →
              </span>
              <span className="sr-only">to</span>
              <span>{route.destination.code}</span>
              <span title={farCity} className="min-w-0 text-[13px] font-normal text-muted">
                {farCity}
              </span>
            </p>
          )
        )}
        {children}
        {note && (
          <p data-note className="text-xs text-muted">
            {note}
          </p>
        )}
        {procedure && (
          <p data-procedure className="text-xs text-muted">
            {procedure}
          </p>
        )}
        {journey?.endLine && <p className={END_LINE}>{journey.endLine}</p>}
        <Delays here={here} status={status} direction={direction} far={far?.country === "US" ? far.code : null} />
      </SheetBody>
    </section>
  );
}

/** What the aircraft is, on its own bold line, and under it who flies it and its tail number. */
function AircraftLines({ aircraft, airline, registration }: { aircraft: string; airline: string | null; registration: string | null }) {
  const who = [airline, registration].filter(Boolean).join(" · ");
  return (
    <div data-aircraft className="min-w-0">
      <p className="text-base font-semibold">{aircraft}</p>
      {who && <p className="text-sm text-muted">{who}</p>}
    </div>
  );
}

/**
 * The followed flight on the map, between its two dioramas: its progress, speed, height and estimated arrival, and
 * the En-route view's camera switch while the map follows it. Stop lets go of the journey there.
 */
export function JourneyCard({ journey, onStop, camera, cameras, onCamera }: { journey: JourneyViewData; onStop: () => void; /** The En-route view's camera, and those offered (null while the map does not follow the flight). */ camera: EnRouteCamera; cameras: readonly EnRouteCamera[] | null; onCamera: (camera: EnRouteCamera) => void }) {
  const { height, docked, settle } = useInSheet();
  const facts: [string, string][] = [["Speed", journey.speed], ["Altitude", journey.altitude], ...(journey.arrival ? [["ETA", journey.arrival] as [string, string]] : [])];
  const flown = journey.share === null ? "" : `${Math.round(Math.max(0, Math.min(1, journey.share)) * 100)}% flown`;
  // Tucked, the title row leads with what the aircraft is.
  const tucked = height === "tucked" && !docked;
  const way = journey.from && journey.to ? `${journey.from} to ${journey.to}` : null;
  const sub = [tucked ? journey.aircraft : null, way, flown].filter(Boolean).join(", ");
  return (
    <section aria-label={`Followed flight ${journey.callsign}`} className={PANE}>
      <SheetHead title={journey.callsign} sub={sub}>
        {cameras && tucked && <CamerasButton onPress={() => settle("half")} />}
        <FollowButton following onFollow={onStop} />
      </SheetHead>
      <SheetBody>
        <CardPhoto key={journey.hex} hex={journey.hex} />
        <AircraftLines aircraft={journey.aircraft} airline={journey.airline} registration={journey.registration} />
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className={`${BADGE} ${STATE_BADGE[PHASE_STATE[journey.phase]]}`}>{journey.phase}</span>
        </p>
        <Facts facts={facts} />
        {cameras && <EnRouteSwitch camera={camera} cameras={cameras} onChange={onCamera} />}
        <JourneyPanel journey={journey} />
        {/* What the map draws of the way ahead that is published, cited as the diorama's flight card cites its own. */}
        {journey.procedures.map((line) => (
          <p key={line} data-journey-procedure className="text-xs text-muted">
            {line}
          </p>
        ))}
        {journey.estimated && (
          <p data-note className="text-xs text-muted">
            {ESTIMATES_NOTE}
          </p>
        )}
        {journey.endLine && <p className={END_LINE}>{journey.endLine}</p>}
      </SheetBody>
    </section>
  );
}
