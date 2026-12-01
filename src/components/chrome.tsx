import { type KeyboardEvent, type ReactNode, type Ref, useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { FlightState, TrafficCounts } from "@/lib/aircraft-state";
import { type Airport, AIRPORTS } from "@/lib/airports";
import { currentFeedStatus, type FeedChannel, type FeedStatus, liveDot, type LiveState, readoutNote, type TrafficReadout, trafficReadout, watchFeed } from "@/lib/feed-health";
import { type NasStatus, programsFor } from "@/lib/faa-status";
import { describeWeather, describeWind, formatVisibility, type Metar } from "@/lib/metar";
import { cutMovements, MOVEMENT_ROWS, type Movements as MovementsData, movementsFoot } from "@/lib/movements";
import type { OpsBoardRow, OpsView } from "@/lib/path-pulse";
import type { CameraMode } from "@/lib/scene/cameras";
import { type EnRouteCamera, enRouteShortcut } from "@/lib/globe/en-route";
import { GRAPHICS_CHOICES, type GraphicsChoice, type GraphicsState } from "@/lib/graphics";
import type { ReplayRate } from "@/lib/replay";
import type { ThemeKey } from "@/lib/scene/theme";
import { TURN_STEP, ZOOM_STEP } from "@/lib/scene/view-keys";
import { type JourneyView as JourneyViewData, PHASE_STATE } from "@/lib/journey-view";
import type { FlightCard as FlightCardData } from "@/lib/traffic-view";
import { RADAR_CREDIT } from "@/lib/radar";
import { AirportPicker } from "./airport-picker";
import { CardPhoto } from "./card-photo";
import type { RadarControl } from "./use-radar";
import { RAISED, RING } from "./shadows";
import { useHeightLayer } from "./use-layers";
import { usePopover } from "./use-popover";

/**
 * The UI around the model, in the light, dark (night ops) and satellite themes: one layout for wide
 * screens (xl and up) and a stacked one for phones and tablets. Every colour is a token from
 * globals.css, so the theme switches them all at once.
 */

export const STATE_LABEL: Record<FlightState, string> = {
  arriving: "Arriving",
  departing: "Departing",
  taxiing: "Taxiing",
  parked: "At gate",
};

export const STATE_SWATCH: Record<FlightState, string> = {
  arriving: "bg-arriving",
  departing: "bg-departing",
  taxiing: "bg-taxiing",
  parked: "bg-parked",
};

const STATE_BADGE: Record<FlightState, string> = {
  arriving: "bg-badge-arriving text-badge-arriving-ink",
  departing: "bg-badge-departing text-badge-departing-ink",
  taxiing: "bg-badge-taxiing text-badge-taxiing-ink",
  parked: "bg-badge-parked text-badge-parked-ink",
};

/** A media query for the wide layout (Tailwind's xl), for the code that has to know which layout is on. */
export const WIDE = "(width >= 80rem)";

/**
 * Where the flight card and the traffic tabs stand in a column at the right, as on a wide screen: wide, and on a landscape window too
 * short for the stacked rows to leave the model any room (globals.css, "A short landscape window"). The scene frames the airport left of it.
 */
export const COLUMN_BESIDE = `${WIDE}, (48rem <= width < 80rem) and (max-height: 40rem)`;

/**
 * The stacked layout as a phone or a tall tablet has it, in which the view buttons sit above the tabs and the flight card below them: not the
 * wide layout, and not the short landscape one (COLUMN_BESIDE), which has its own. The page puts its DOM in the order that is seen.
 */
export const STACKED = "(width < 80rem) and (not ((width >= 48rem) and (height <= 40rem)))";

/** A phone, upright: narrower than a tablet's 48rem. */
export const PHONE = "(width < 48rem)";

/** The selected flight's card, as the layout finds it to keep clear of it: by its own mark, not by its label's wording. */
export const FLIGHT_CARD = "[data-flight-card]";

/** Whether a media query matches now, as React state; `server` (false unless said) on the server, which has no window to ask. */
export function useMedia(query: string, server = false): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => server);
}

interface HeaderProps {
  airport: Airport;
  /** Switches the page to another airport. */
  onAirport: (code: Airport["code"]) => void;
  /** Whether the picker takes focus as it appears: after a pick, the page below is rebuilt and the focus would be lost. */
  focusPicker: boolean;
  /** On the world map the header names the map, not the airport the picker is on. */
  onMap?: boolean;
  /** The aircraft the map draws in view, and how many of those the filters leave showing; null while it shows none (zoomed out past them, or none read yet). */
  inView?: { shown: number; total: number } | null;
  /** The alerts control, beside the picker. */
  alerts?: ReactNode;
}

export function Header({ airport, onAirport, focusPicker, onMap = false, inView = null, alerts }: HeaderProps) {
  const title = onMap ? "Live map" : `${airport.code.toUpperCase()} Live`;
  const subtitle = onMap ? [`${AIRPORTS.length} airports`, inView !== null ? `${inView.shown.toLocaleString("en-US")}${inView.shown === inView.total ? "" : ` of ${inView.total.toLocaleString("en-US")}`} aircraft in view` : ""].filter(Boolean).join(" · ") : airport.name;
  return (
    <>
      {/* Light and dark set the title straight on the model, so a fade in the colour the model clears to (the page colour, lit by the hour) keeps it legible over buildings; satellite has its own panel. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[92px] bg-linear-to-b from-(--scene-clear) from-45% to-transparent in-data-[theme=satellite]:hidden xl:h-[120px]"
      />
      {/* Clicks pass through the row itself: on a short window the radar toggle sits in its gap (RadarToggle). The text and the picker with its bell take them back: the subtitle's tooltip and its selection need them. */}
      <div className="atc-title pointer-events-none absolute z-40 inset-x-4 top-4 flex items-center justify-between gap-4 xl:inset-x-auto xl:left-8 xl:top-7 xl:justify-start">
        {/* At 1280 the airport's name, the picker and the alerts bell leave the search box 3 px; a long name gives way to them. */}
        <div className="pointer-events-auto flex min-w-0 flex-col gap-0.5 xl:max-[1500px]:max-w-[220px]">
          <h1 className="text-xl font-bold tracking-[-0.01em] max-xl:leading-6 @max-[20rem]/page:whitespace-nowrap @max-[20rem]/page:text-[length:min(1.25rem,5.5vw)]">{title}</h1>
          {/* Two lines before it is cut, so a long airport name reads in full: the row keeps clear of the search box below it either way. */}
          <p title={subtitle} className="line-clamp-2 text-xs leading-[15px] text-muted xl:text-[13px] xl:leading-[17px]">{subtitle}</p>
        </div>
        <div className="pointer-events-auto flex items-center gap-2">
          <AirportPicker airport={airport} onPick={onAirport} focusOnMount={focusPicker} />
          {alerts}
        </div>
      </div>
    </>
  );
}

/** The header's search box lives in its own file; it is exported here with the rest of the chrome. */
export { Search } from "./search-box";


/** The room a wide screen leaves the counts: from the right margin (32 px) to the filter button's badge (centre + 262 px, 6 px of badge, an 8 px gap). */
const COUNTS_ROOM = "xl:max-w-[calc(50vw-308px)]";

/**
 * The counts, or `note` in their place when there is no traffic to count (the fixture holds only Atlanta's).
 * With the filters on they count what is left showing, and the first says how many of all there are. Below
 * the wide layout they share their row with the wind (WeatherReadout, at its right end), so the moving count
 * goes: the Movements tab under it gives the same figure.
 */
export function Counts({ counts, total = null, note, readout = "ready" }: { counts: TrafficCounts | null; total?: number | null; note: string | null; readout?: TrafficReadout }) {
  if (note) {
    return (
      // Kept left of the wind at the row's right end (9rem leaves it its widest, "270° 25 kt" in the night theme's type), in two lines at most.
      <div aria-live="polite" className={`counts absolute left-4 top-33 max-xl:right-[9rem] @max-[20rem]/page:right-[136px] xl:left-auto xl:right-8 xl:top-7 ${COUNTS_ROOM}`}>
        <div className={`w-fit rounded-xl bg-surface px-3 py-2 text-xs leading-4 text-ink-2 xl:px-3.5 xl:py-2.5 xl:text-[13px] xl:leading-normal ${RING}`}>{note}</div>
      </div>
    );
  }
  // Until the feed has answered, or with nothing to read it from, the figures are a dash: a zero would say the airfield is empty.
  const counted = readout === "ready" ? counts : null;
  const filtered = counted !== null && total !== null && counted.tracked !== total;
  const reason = readoutNote(readout);
  // Below the wide layout a tile can be left out: the moving count always (the Movements tab gives it), the others while the reason takes their place.
  const narrowHidden = "max-xl:hidden!";
  const items: { n: number | undefined; label: string; of?: string; narrow: string }[] = [
    { n: counted?.tracked, label: "tracked", of: filtered ? `of ${total}` : undefined, narrow: reason ? narrowHidden : "" },
    { n: counted?.onGround, label: "on the ground", narrow: reason ? narrowHidden : "" },
    { n: counted?.moving, label: "moving", narrow: narrowHidden },
  ];
  // Without figures, a wide screen keeps the dashes, with the reason as their tooltip and read out (the movements list beside them says it too).
  // Below it the list is folded and a phone has no tooltip, so the reason, in its short form, takes the dashes' place, left of the wind as `note` is.
  return (
    // On a wide screen the row is right-anchored and grows left toward the filter button, so it is held to the room between them (COUNTS_ROOM)
    // and each count is a two-line tile (the figure over its label), which keeps the widest readout narrower than that room at 1280 in every theme.
    // A phone narrower than 24rem has the same tiles: in one line each, the two and the wind beside them are wider than the screen.
    <div aria-live="polite" aria-busy={readout === "loading"} title={reason} className={`counts absolute left-4 top-33 flex gap-2 @max-[20rem]/page:gap-[4px] xl:left-auto xl:right-8 xl:top-7 xl:flex-wrap xl:justify-end ${reason ? "max-xl:right-[9rem] @max-[20rem]/page:right-[136px]" : ""} ${COUNTS_ROOM}`}>
      {reason && <span className="sr-only max-xl:hidden">{reason}</span>}
      {reason && <div className={`w-fit rounded-xl bg-surface px-3 py-2 text-xs leading-4 text-ink-2 xl:hidden ${RING}`}>{readoutNote(readout, { short: true })}</div>}
      {items.map(({ n, label, of, narrow }) => (
        <div key={label} className={`rounded-xl bg-surface px-3 py-2 text-[13px] text-ink-2 @max-[20rem]/page:px-[8px] @max-[24rem]/page:flex @max-[24rem]/page:flex-col @max-[24rem]/page:py-[5px] @max-[24rem]/page:text-[11px] @max-[24rem]/page:leading-3.5 xl:flex xl:flex-col xl:px-3.5 xl:py-[5px] xl:text-[11px] xl:leading-3.5 ${narrow} ${RING}`}>
          <span className="@max-[24rem]/page:text-[15px] @max-[24rem]/page:leading-5 @max-[24rem]/page:text-ink xl:text-[15px] xl:leading-5 xl:text-ink">
            <strong className="font-bold text-ink tabular-nums">{n ?? "—"}</strong> {of && <span className="tabular-nums">{of} </span>}
          </span>
          {label}
        </div>
      ))}
    </div>
  );
}

/**
 * The wind from the airport's METAR, as the counts read: the wind always, then the visibility when it
 * is under 10 miles and the weather when there is any. Below the wide layout only the wind, shortened,
 * at the right end of the counts' row, so the two take one row of the screen and not two.
 */
export function WeatherReadout({ metar }: { metar: Metar | null }) {
  if (!metar?.wind) return null;
  const weather = describeWeather(metar);
  const visibility = metar.visibilityM !== null && metar.visibilityM < 15_000 ? formatVisibility(metar.visibilityM) : null;
  return (
    <p
      data-weather
      title={metar.raw}
      className={`absolute right-4 top-[8.375rem] flex gap-1.5 whitespace-nowrap rounded-xl bg-surface px-2.5 py-2 text-xs text-ink-2 @max-[24rem]/page:top-[8.625rem] @max-[20rem]/page:px-[8px] @max-[20rem]/page:text-[11px] min-[400px]:px-3 min-[400px]:text-[13px] xl:left-8 xl:right-auto xl:top-[108px] xl:max-[1500px]:top-[124px] xl:px-3.5 xl:py-2.5 ${RING}`}
    >
      <span>
        Wind <strong className="font-bold text-ink tabular-nums xl:hidden">{describeWind(metar.wind, { short: true })}</strong>
        <strong className="hidden font-bold text-ink tabular-nums xl:inline">{describeWind(metar.wind)}</strong>
      </span>
      {visibility && <span className="hidden tabular-nums xl:inline">· {visibility}</span>}
      {weather && <span className="hidden xl:inline">· {weather}</span>}
    </p>
  );
}

/** A card's badge and Follow button on a page narrower than 20rem: no larger than the width has room for, so they leave the callsign some. */
const NARROW_PILL = "@max-[20rem]/page:px-[8px] @max-[20rem]/page:text-[length:min(0.75rem,4vw)]";

/** A flight card's callsign and the row it heads, on the flight's own card and its Journey's. */
const CARD_TITLE = "truncate text-lg font-bold tracking-[-0.01em] @max-[20rem]/page:text-[length:min(1.125rem,5vw)] xl:text-xl roomy:text-2xl";
const CARD_HEAD = "flex items-start justify-between gap-3 @max-[20rem]/page:gap-[6px]";

interface FlightCardProps {
  card: FlightCardData | null;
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
  /** On the world map, what the flight is doing (the journey's phases) in the badge's place, and a quiet line under the facts. */
  phase?: string;
  note?: string | null;
  /** The flight cannot be followed (on the map, one that has left the feed): the toggle is dimmed and does nothing. */
  unavailable?: boolean;
  /**
   * Phones: the card opens as a summary (who, what state, what it is doing, Follow) so the
   * model keeps the screen, and its line of what the flight is doing opens the rest.
   */
  compact?: boolean;
}

const CHEVRON = (
  <svg aria-hidden viewBox="0 0 16 16" className="size-4 shrink-0 text-muted transition-transform group-aria-expanded/more:rotate-180">
    <path d="M4 6.5 8 10.5l4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const CHECK = (
  <svg aria-hidden viewBox="0 0 16 16" className="size-3.5 shrink-0">
    <path d="M3 8.5 6.5 12 13 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export function FlightCard({ card, procedure = null, here, status, following, onFollow, journey = null, enRoute = null, phase, note = null, unavailable = false, compact = false }: FlightCardProps) {
  // Which flight the compact card was opened for: picking another one starts it folded again.
  const [openFor, setOpenFor] = useState<string | null>(null);
  // The diorama's card and the map's can both be on the page: each names its own details.
  const details = useId();
  // On a wide screen the card heads a column that scrolls: a flight picked from further down (or on the map) brings it back into view.
  const sectionRef = useRef<HTMLElement>(null);
  const cardId = card?.id;
  useEffect(() => {
    if (cardId) sectionRef.current?.closest("[data-column-scroll]")?.scrollTo({ top: 0 });
  }, [cardId]);
  if (!card) return null;
  const open = !compact || openFor === card.id;
  const { route, direction, gate } = card;
  const far = route ? (direction === "outbound" ? route.destination : route.origin) : null;
  const gateLabel = gate ? (gate.left ? `Left ${gate.kind}` : gate.kind === "gate" ? "Gate" : "Stand") : "";
  const place = gate ? `${gateLabel} ${gate.ref}` : null;
  // Parked at a gate, the badge already says "At gate" and the gate fact says which one.
  const headline = card.state === "parked" && gate && !gate.left ? null : card.headline;
  const farCity = route ? (direction === "outbound" ? `to ${route.destination.city}` : `from ${route.origin.city}`) : "";
  // On a journey the estimated time of arrival takes the heading's place, once there is one.
  const facts: [string, string][] = [
    ["Speed", card.speed],
    journey?.arrival ? ["ETA", journey.arrival] : ["Heading", card.heading],
    ["Altitude", card.altitude],
  ];
  // The tail number ends the operator line, where a tracker's reader looks for who and what it is.
  const tail = card.registration ? (card.operator ? `· ${card.registration}` : card.registration) : "";
  const operator = [card.operator, tail].filter(Boolean).join(" ");
  // One name for the toggle in both states, so a screen reader hears "Follow this flight, pressed";
  // the tick and the selected colours (a picked movements row's) show the state.
  const toggle = following ? "bg-selected text-ink shadow-[0_0_0_1px_var(--color-selected-ring)]" : "bg-accent text-on-accent";
  return (
    <section
      ref={sectionRef}
      data-flight-card
      aria-label={`Selected flight ${card.callsign}`}
      className="pointer-events-auto relative flex shrink-0 flex-col gap-2 rounded-2xl bg-surface px-4 py-3.5 shadow-[0_8px_24px_rgba(20,20,20,0.08),0_0_0_1px_var(--color-hairline)] max-xl:order-last max-xl:mt-auto cramped:group-has-[[data-open=true]]/side:hidden max-xl:group-has-[[data-open=true]_[data-expanded]]/side:hidden xl:p-4 roomy:gap-3 roomy:p-5"
    >
      {open && <CardPhoto key={card.id} hex={card.id} />}
      <div className={CARD_HEAD}>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className={CARD_TITLE}>{card.callsign}</h2>
          {operator && (
            <p title={operator} className="line-clamp-2 text-[13px] text-muted xl:text-sm">
              {card.operator}
              {card.operator && tail && " "}
              {/* In one piece, so a narrow card moves the whole tail number to the next line rather than splitting it from its separator. */}
              {tail && <span className="whitespace-nowrap">{tail}</span>}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 @max-[20rem]/page:gap-[6px]">
          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${NARROW_PILL} ${STATE_BADGE[card.state]}`}>{phase ?? STATE_LABEL[card.state]}</span>
          {/* The compact toggle, so the card stays short enough to leave the map (or, on a short wide screen, the list) in view. */}
          <button
            type="button"
            aria-pressed={following}
            aria-label="Follow this flight"
            disabled={unavailable}
            onClick={() => onFollow(!following)}
            className={`flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold ${NARROW_PILL} disabled:opacity-45 xl:min-h-9 roomy:hidden ${toggle}`}
          >
            {following && CHECK}
            Follow
          </button>
        </div>
      </div>
      {enRoute && <EnRouteSwitch camera={enRoute.camera} cameras={enRoute.cameras} onChange={enRoute.onChange} />}
      {compact && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={details}
          onClick={() => setOpenFor(open ? null : card.id)}
          className="group/more -mx-1 -my-1.5 flex min-h-11 items-center justify-between gap-2 rounded-lg px-1 text-left text-sm font-semibold"
        >
          <span className="min-w-0 truncate">{headline ?? place ?? "Details"}</span>
          <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-muted">
            {open ? "Less" : "More"}
            {CHEVRON}
          </span>
        </button>
      )}
      {open && (
        <div id={details} className="contents">
          {journey ? (
            <JourneyPanel journey={journey} />
          ) : route ? (
            <p data-route className="flex min-w-0 items-baseline gap-2 text-[15px] font-semibold tabular-nums xl:text-base">
              <span>{route.origin.code}</span>
              <span aria-hidden className="text-muted">
                →
              </span>
              <span className="sr-only">to</span>
              <span>{route.destination.code}</span>
              <span title={farCity} className="line-clamp-2 min-w-0 text-[13px] font-normal text-muted">
                {farCity}
              </span>
              {/* A short window hides the facts, so the gate comes up onto this line. */}
              {place && <span className="hidden shrink-0 text-[13px] text-ink-2 max-xl:short:inline">· {place}</span>}
            </p>
          ) : (
            place && <p className="hidden text-sm font-semibold max-xl:short:block">{place}</p>
          )}
          {headline && !compact && <p className="text-sm font-semibold max-xl:short:hidden roomy:text-[15px]">{headline}</p>}
          <dl className="flex justify-between gap-x-6 gap-y-2 max-xl:flex-wrap max-xl:short:hidden">
            {facts.map(([label, value]) => (
              <div key={label} title={label === "ETA" ? ESTIMATE : undefined} className="flex flex-col gap-0.5">
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="whitespace-nowrap text-[15px] font-semibold tabular-nums roomy:text-base">{value}</dd>
                {/* Under the height, whether it is climbing or descending: a line of its own, so the row is no wider with a gate beside it. */}
                {label === "Altitude" && card.climb && (
                  <dd data-climb className="whitespace-nowrap text-xs text-muted tabular-nums">
                    {/* The arrows are read out as words. */}
                    <span aria-hidden>{card.climb.shown}</span>
                    <span className="sr-only">{card.climb.said}</span>
                  </dd>
                )}
              </div>
            ))}
            {/* A gate makes a fourth fact on the same row, so it never makes the card taller. */}
            {gate && (
              <div className="flex flex-col gap-0.5">
                <dt className="text-xs text-muted">{gateLabel}</dt>
                <dd data-gate className="whitespace-nowrap text-[15px] font-semibold tabular-nums roomy:text-base">
                  {gate.ref}
                </dd>
              </div>
            )}
          </dl>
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
        </div>
      )}
      <button
        type="button"
        aria-pressed={following}
        disabled={unavailable}
        onClick={() => onFollow(!following)}
        className={`hidden min-h-11 items-center justify-center gap-2 rounded-[10px] text-[15px] font-semibold disabled:opacity-45 roomy:flex ${toggle}`}
      >
        {following && CHECK}
        Follow this flight
      </button>
    </section>
  );
}

/** What the ETA is, for its title: an estimated time of arrival, from the distance left and the ground speed now. */
const ESTIMATE = "Estimated time of arrival, from the distance left and the ground speed now";
/** What the map's faint, dashed lines are: the flight card and the journey card say it under the facts, while one is drawn. */
export const ESTIMATES_NOTE = "Faint and dashed lines are estimates.";
/** The line that says a journey ends on the map, in the delay note's box. */
const END_LINE = "text-[13px] text-note xl:rounded-[10px] xl:bg-well xl:px-3 xl:py-2 roomy:leading-[1.45]";

/**
 * A journey's progress, in the route line's place: the two codes with the way between them, the flown
 * part solid up to the aircraft, and the distance flown and left under it.
 */
function JourneyPanel({ journey }: { journey: JourneyViewData }) {
  const share = journey.share === null ? null : `${(Math.max(0, Math.min(1, journey.share)) * 100).toFixed(1)}%`;
  return (
    <div data-journey className="flex flex-col gap-1">
      <p className="flex min-w-0 items-center gap-2.5 text-[15px] font-semibold tabular-nums xl:text-base">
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
  );
}

/** The En-route view's cameras as the Journey card names them. */
const EN_ROUTE_LABELS: Record<EnRouteCamera, string> = { map: "Map", chase: "Chase", cockpit: "Cockpit", side: "Side", top: "Top" };

/**
 * The En-route view's camera switch on the Journey card: the flat map, or a 3D camera riding along with the
 * flight. Offered from the origin's Diorama (on the flight card there) until the destination's has the
 * flight (`cameras`), on every viewport; the keys 1 to 5 pick them too (enRouteKey), as each button's
 * shortcut says. One row at every width: a column a camera, each as wide as its name, with the type and the
 * padding a size smaller on the narrowest phones and on the wide screens' card, where five would not fit, and
 * still 6 px clear of each pill's ends (4 px on a page under 20rem, or 44 px each would not fit). There the row also reaches into the card's own margin. Focused, a button is ringed in the ink colour with a gap of the card's
 * own colour, so the ring reads round the pressed pill (the ink colour itself in Light) as round the others.
 */
export function EnRouteSwitch({ camera, cameras, onChange }: { camera: EnRouteCamera; cameras: readonly EnRouteCamera[]; onChange: (camera: EnRouteCamera) => void }) {
  return (
    <div role="group" aria-label="En-route camera" className="grid auto-cols-auto grid-flow-col gap-1 self-start rounded-2xl bg-well p-1 @max-[23rem]/page:-mx-2 @max-[23rem]/page:gap-0 @max-[23rem]/page:p-[2px] @max-[20rem]/page:-mx-3">
      {cameras.map((key) => (
        <button
          key={key}
          type="button"
          aria-pressed={key === camera}
          aria-keyshortcuts={enRouteShortcut(key)}
          title={`${EN_ROUTE_LABELS[key]} (${enRouteShortcut(key)})`}
          onClick={() => onChange(key)}
          className={`min-h-11 whitespace-nowrap rounded-full px-2.5 text-sm font-semibold outline-none focus-visible:relative focus-visible:z-10 focus-visible:shadow-[0_0_0_2px_var(--color-surface),0_0_0_4px_var(--color-ink)] max-xl:min-w-[44px] @max-[23rem]/page:px-[6px] @max-[23rem]/page:text-[length:min(0.8125rem,4vw)] @max-[20rem]/page:px-[4px] xl:min-h-8 xl:px-1.5 xl:text-[13px] ${key === camera ? "bg-accent text-on-accent" : "bg-transparent text-ink-2"}`}
        >
          {EN_ROUTE_LABELS[key]}
        </button>
      ))}
    </div>
  );
}

/**
 * The followed flight on the map, between its two dioramas: the flight card's own panel, with the
 * journey's progress, speed, height and estimated arrival, and the En-route view's camera switch while the
 * map follows it. Its toggle lets go of the journey there.
 */
export function JourneyCard({
  journey,
  onStop,
  camera,
  cameras,
  onCamera,
  notice = null,
}: {
  journey: JourneyViewData;
  onStop: () => void;
  /** The En-route view's camera, and those offered (null while the map does not follow the flight). */
  camera: EnRouteCamera;
  cameras: readonly EnRouteCamera[] | null;
  onCamera: (camera: EnRouteCamera) => void;
  /** Says the 3D view gave way to Map by itself (WebGL failed, or it could not keep up); null with nothing to say. */
  notice?: string | null;
}) {
  const facts: [string, string][] = [
    ["Speed", journey.speed],
    ["Altitude", journey.altitude],
    ...(journey.arrival ? [["ETA", journey.arrival] as [string, string]] : []),
  ];
  const toggle = "bg-selected text-ink shadow-[0_0_0_1px_var(--color-selected-ring)]";
  // In a 3D camera on a short phone (320x700: under 640 px wide and 800 tall) the card folds to its head, the
  // switch and the progress, so the band below it still holds the whole aircraft: the facts and the notes come back on Map.
  const fold = camera !== "map" ? "max-sm:cramped:hidden" : "";
  return (
    <section
      aria-label={`Followed flight ${journey.callsign}`}
      className="pointer-events-auto flex shrink-0 flex-col gap-2 rounded-2xl bg-surface px-4 py-3.5 shadow-[0_8px_24px_rgba(20,20,20,0.08),0_0_0_1px_var(--color-hairline)] xl:p-4 roomy:gap-3 roomy:p-5"
    >
      <div className={CARD_HEAD}>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className={CARD_TITLE}>{journey.callsign}</h2>
          {journey.operator && (
            <p title={journey.operator} className="line-clamp-2 text-[13px] text-muted xl:text-sm">
              {journey.operator}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 @max-[20rem]/page:gap-[6px]">
          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${NARROW_PILL} ${STATE_BADGE[PHASE_STATE[journey.phase]]}`}>{journey.phase}</span>
          <button type="button" aria-pressed aria-label="Follow this flight" onClick={onStop} className={`flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold ${NARROW_PILL} xl:min-h-9 roomy:hidden ${toggle}`}>
            {CHECK}
            Follow
          </button>
        </div>
      </div>
      {cameras && <EnRouteSwitch camera={camera} cameras={cameras} onChange={onCamera} />}
      {/* Always there, empty and hidden while there is nothing to say: a live region announces only what changes inside it once it exists. */}
      <p data-en-route-notice role="status" className={notice ? "text-xs text-ink-2" : "sr-only"}>
        {notice}
      </p>
      <JourneyPanel journey={journey} />
      <dl className={`flex justify-between gap-x-6 gap-y-2 max-xl:flex-wrap max-xl:short:hidden ${fold}`}>
        {facts.map(([label, value]) => (
          <div key={label} title={label === "ETA" ? ESTIMATE : undefined} className="flex flex-col gap-0.5">
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="whitespace-nowrap text-[15px] font-semibold tabular-nums roomy:text-base">{value}</dd>
          </div>
        ))}
      </dl>
      {/* What the map draws of the way ahead that is published, cited as the diorama's flight card cites its own. */}
      {journey.procedures.map((line) => (
        <p key={line} data-journey-procedure className={`text-xs text-muted ${fold}`}>
          {line}
        </p>
      ))}
      {journey.estimated && (
        <p data-note className={`text-xs text-muted ${fold}`}>
          {ESTIMATES_NOTE}
        </p>
      )}
      {journey.endLine && <p className={`${END_LINE} ${fold}`}>{journey.endLine}</p>}
      <button type="button" aria-pressed onClick={onStop} className={`hidden min-h-11 items-center justify-center gap-2 rounded-[10px] text-[15px] font-semibold roomy:flex ${toggle}`}>
        {CHECK}
        Follow this flight
      </button>
    </section>
  );
}

/**
 * What the FAA says is slowing this flight's airports, or that nothing is. Airport-wide, so it says so.
 * At most two lines, the whole of it in the title, except on a wide screen with the height for the full box.
 * (One line cut "right now" off at 1280 in the satellite theme's wider type.)
 */
function Delays({ here, status, direction, far }: { here: string; status: NasStatus | null | undefined; direction: FlightCardData["direction"]; far: string | null }) {
  if (status === undefined) return null;
  const line =
    "line-clamp-2 text-[13px] text-note max-xl:short:hidden xl:rounded-[10px] xl:bg-well xl:px-3 xl:py-2 roomy:whitespace-normal roomy:p-3 roomy:leading-[1.45]";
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
    <ul data-delays aria-label="FAA delay programs" title={text} className={`${line} roomy:flex roomy:flex-col roomy:gap-1.5`}>
      {programs.map((p, i) => (
        <li key={i} className="inline">
          {i > 0 && <span className="roomy:hidden">; </span>}
          <strong className="font-semibold text-ink">{p.airport}</strong> {p.summary}
          {p.reason ? <span className="text-muted"> · {p.reason}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * Turn, zoom and go back to the framed view: the buttons for what drags, the wheel, pinches and the
 * keyboard do. A column at the bottom left on wide screens, with the camera switch beside it along its
 * foot. On phones and tablets a column at the right, from the traffic tabs' row down: the camera and map
 * style button first (MapStyleMenu, in `before`), then the view buttons, with Reset view as one more. A
 * column, so the rows above the model are only the counts with the wind and the tabs; it steps aside while
 * a sheet is open over it (globals.css). On the world map, a row at the foot.
 */
export function ViewControls({
  moved,
  onTurn,
  onZoom,
  onReset,
  before,
  children,
}: {
  moved: boolean;
  onTurn: (deg: number) => void;
  onZoom: (factor: number) => void;
  onReset: () => void;
  /** Drawn ahead of the view buttons, in the DOM as on screen: the map style on phones and tablets, the camera picker on a short landscape window. */
  before?: ReactNode;
  /** Drawn after them: the camera switch on wide screens. */
  children?: ReactNode;
}) {
  const btn = "flex size-11 items-center justify-center rounded-full text-ink-2 hover:bg-well @max-[20rem]/page:size-[44px] xl:size-10";
  const icon = (d: string) => (
    <svg aria-hidden viewBox="0 0 16 16" className="size-4">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
  return (
    // On the world map the stacked layout has no counts or column to sit under: the buttons go to the
    // foot, in one row with the map style above the time bar, clear of the map (MAP_FOOT).
    <div data-map-foot className={`view-controls absolute right-4 top-46 flex flex-col items-end gap-2 xl:bottom-[84px] xl:left-8 xl:right-auto xl:top-auto xl:items-start ${MAP_FOOT} max-xl:in-data-on-map:left-4 max-xl:in-data-on-map:right-auto`}>
      <div className="flex flex-col items-end gap-2 max-xl:in-data-on-map:flex-row max-xl:in-data-on-map:items-center xl:flex-row xl:gap-3">
        {before}
        <div role="group" aria-label="View" className={`flex flex-col gap-0.5 rounded-full bg-surface p-1 @max-[20rem]/page:p-[4px] max-xl:in-data-on-map:flex-row ${RAISED}`}>
          <button type="button" aria-label="Zoom in" title="Zoom in (scroll, +)" className={btn} onClick={() => onZoom(ZOOM_STEP)}>
            {icon("M8 3v10M3 8h10")}
          </button>
          <button type="button" aria-label="Zoom out" title="Zoom out (scroll, -)" className={btn} onClick={() => onZoom(1 / ZOOM_STEP)}>
            {icon("M3 8h10")}
          </button>
          {/* A phone turns the map with two fingers (and the keys Q and E turn it): on the map the row has room only for the map style, zoom and Reset view, and on a phone narrower than 28rem the column stays short enough to keep clear of the flight card without them. */}
          <button type="button" aria-label="Turn left" title="Turn left (right-drag, Q)" className={`${btn} @max-[28rem]/page:hidden max-sm:in-data-on-map:hidden`} onClick={() => onTurn(-TURN_STEP)}>
            {icon("M5.5 3.5 2.5 6.5l3 3M2.5 6.5H10a3.5 3.5 0 0 1 0 7H7")}
          </button>
          <button type="button" aria-label="Turn right" title="Turn right (right-drag, E)" className={`${btn} @max-[28rem]/page:hidden max-sm:in-data-on-map:hidden`} onClick={() => onTurn(TURN_STEP)}>
            {icon("M10.5 3.5l3 3-3 3M13.5 6.5H6a3.5 3.5 0 0 0 0 7h3")}
          </button>
          {moved && (
            <button type="button" aria-label="Reset view" title="Reset view" className={`${btn} xl:hidden`} onClick={onReset}>
              {icon("M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10")}
            </button>
          )}
        </div>
        {children}
      </div>
      {moved && (
        <button type="button" onClick={onReset} className={`hidden min-h-10 rounded-full bg-surface px-4 text-sm font-semibold text-ink-2 xl:block ${RAISED}`}>
          Reset view
        </button>
      )}
    </div>
  );
}

/**
 * The weather radar layer's switch, on the world map where the counts sit on a diorama. While it is on,
 * RainViewer's credit shows beside it, as their terms ask, with the age of the frame drawn.
 */
export function RadarToggle({ radar }: { radar: RadarControl }) {
  const sweep = (
    <svg aria-hidden viewBox="0 0 16 16" className="size-4 shrink-0">
      <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="8" cy="8" r="2.8" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M8 8 12.4 3.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
  const note =
    radar.status === "unavailable" ? (
      <span>Radar unavailable right now</span>
    ) : radar.status === "loading" ? (
      <span>Loading radar · </span>
    ) : radar.age ? (
      <span className="max-xl:short:hidden">Radar · {radar.age} · </span>
    ) : null;
  // Under the search on phones and wide screens; on a short window, which has no room for another row,
  // in the header's row between the title and the airport picker, with the age of the frame left out.
  return (
    <div data-radar className="absolute left-4 top-33 flex items-center gap-2 max-xl:short:sm:left-[260px] max-xl:short:sm:top-4 max-xl:short:sm:z-45 xl:left-8 xl:top-[108px]">
      <div role="group" aria-label="Layers" className={`rounded-full bg-surface p-1 ${RAISED}`}>
        <button
          type="button"
          aria-pressed={radar.on}
          onClick={radar.toggle}
          title="Weather radar"
          className={`flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold xl:min-h-9 ${radar.on ? "bg-accent text-on-accent" : "bg-transparent text-ink-2"}`}
        >
          {sweep}
          Radar
        </button>
      </div>
      {radar.on && (
        <p aria-live="polite" className={`max-w-[calc(100vw-9.5rem)] rounded-2xl bg-surface px-3 py-2 text-xs leading-snug text-ink-2 ${RING}`}>
          {note}
          {radar.status !== "unavailable" && (
            <a href={RADAR_CREDIT.href} target="_blank" rel="noopener" className="underline underline-offset-2">
              {RADAR_CREDIT.text}
            </a>
          )}
        </p>
      )}
    </div>
  );
}

const CAMERA_OPTIONS: { key: CameraMode; label: string; unavailable: string }[] = [
  { key: "orbit", label: "Orbit", unavailable: "" },
  { key: "tower", label: "Tower", unavailable: "This airport's map has no tower" },
  { key: "drone", label: "Drone", unavailable: "Select a flight first" },
  { key: "approach", label: "Approach", unavailable: "Select a flight arriving on a runway" },
];

interface CameraProps {
  camera: CameraMode;
  available: CameraMode[];
  onChange: (camera: CameraMode) => void;
}

/** Where the camera looks from: the orbit, the tower, a drone over the flight or its approach. Wide screens; phones get CameraMenu. */
export function CameraSwitch({ camera, available, onChange }: CameraProps) {
  return (
    <div role="group" aria-label="Camera" className={`hidden gap-1 rounded-full bg-surface p-1 xl:flex ${RAISED}`}>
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
            className={`min-h-9 rounded-full px-3 text-sm font-semibold disabled:cursor-not-allowed disabled:text-muted ${key === camera ? "bg-accent text-on-accent" : "bg-transparent text-ink-2"}`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The camera switch on phones and tablets: the platform's own picker, in the view buttons' row, ahead
 * of them (ViewControls' `before`).
 */
export function CameraMenu({ camera, available, onChange, className = "" }: CameraProps & { className?: string }) {
  return (
    <div className={`xl:hidden ${className}`}>
      <label htmlFor="atc-camera" className="sr-only">
        Camera
      </label>
      <select
        id="atc-camera"
        value={camera}
        onChange={(e) => onChange(e.target.value as CameraMode)}
        className={`min-h-11 appearance-none rounded-full bg-surface bg-[length:10px] bg-[right_12px_center] bg-no-repeat pl-3.5 pr-8 text-base font-semibold text-ink-2 outline-none focus-visible:shadow-[0_0_0_2px_var(--color-ink)] ${RAISED}`}
        style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Cpath d='M1.5 3.5 5 7l3.5-3.5' fill='none' stroke='%23888' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")` }}
      >
        {CAMERA_OPTIONS.map(({ key, label }) => (
          <option key={key} value={key} disabled={!available.includes(key)}>
            {label}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * The selected flight and the traffic panel. On wide screens, the right-hand column: the flight
 * above the panel, down to the map-style switch. On phones and
 * tablets, the band between the traffic tabs and the legend: the tabs at its top (the view buttons' column
 * at their right), the flight at its foot, and the open panel only ever in the space between, so the two
 * can never overlap; where that space is too short for a useful list, or the movements list is expanded
 * to every moving aircraft, the card steps aside while the panel is open. On the world map the foot
 * holds the view buttons with the map style, and the map's credit above those, so the band ends above
 * all of it. The scene measures the wide column (`ref`) to frame the airport in what it leaves free;
 * only the children take clicks, so the empty part of the band never blocks the map. On a tablet the
 * band is no wider than a phone's, at the left: a card stretched across 1000 px reads as a banner, its
 * facts far apart.
 *
 * On a wide screen the card and the panel keep their own heights and the column scrolls as one, so a tall
 * card never squeezes the panel to a clipped row. The scroller reaches 12 px past the column each way so
 * the cards' rings and shadows are not cut, and the column's own box, which the scene measures, stays where
 * it was. Like the column it takes no clicks itself: the wheel over a card scrolls it, and its margins, the
 * gap between the cards and the space below a short column are the map's. Its scrollbar is hidden (it would take its width from the cards): the fade at its
 * foot says there is more below. Narrower, the scroller is no box at all (`contents`).
 */
export function SideColumn({ children, ref }: { children: ReactNode; ref?: Ref<HTMLDivElement> }) {
  const [scrollRef, moreBelow] = useMoreBelow<HTMLDivElement>();
  return (
    <div
      ref={ref}
      className="side-column group/side pointer-events-none absolute inset-x-4 bottom-33 top-46 flex flex-col gap-2 max-xl:short:bottom-19 max-xl:in-data-on-map:bottom-43 max-xl:short:in-data-on-map:bottom-43 max-xl:short:in-data-on-map:top-[128px] md:max-w-[28rem] xl:bottom-[96px] xl:left-auto xl:right-8 xl:top-[104px] xl:w-[300px] xl:gap-3"
    >
      <div
        ref={scrollRef}
        data-column-scroll
        data-more-below={moreBelow || undefined}
        className={`max-xl:contents xl:-m-3 xl:flex xl:max-h-[calc(100%+1.5rem)] xl:flex-col xl:gap-3 xl:overflow-y-auto xl:overscroll-contain xl:p-3 xl:[scrollbar-width:none] ${FADE_BELOW}`}
      >
        {children}
      </div>
    </div>
  );
}

export const STATE_INK: Record<FlightState, string> = {
  arriving: "text-badge-arriving-ink",
  departing: "text-badge-departing-ink",
  taxiing: "text-badge-taxiing-ink",
  parked: "text-badge-parked-ink",
};

/** The fade at the foot of a scrolling list while more of it is below: it reads as more to scroll to, where a row cut through the middle reads as clipped. */
const FADE_BELOW = "data-more-below:[mask-image:linear-gradient(to_bottom,black_calc(100%-2.5rem),transparent)]";

/**
 * Whether a scrolling list has more below what shows, for FADE_BELOW: set on the list as `data-more-below`, and
 * gone at the end of a scroll and on a list that fits, so its last row is never left dimmed.
 */
function useMoreBelow<T extends HTMLElement>(): [(el: T | null) => (() => void) | undefined, boolean] {
  const [more, setMore] = useState(false);
  const ref = useCallback((el: T | null) => {
    if (!el) return;
    const check = () => setMore(el.scrollTop + el.clientHeight < el.scrollHeight - 2);
    check();
    el.addEventListener("scroll", check, { passive: true });
    // The list grows and shrinks as the sheet folds or the window changes, and its rows come and go with the traffic.
    // Its children too: one can grow inside a list held at its height (a card opening its details) and add no node.
    const resized = new ResizeObserver(check);
    const observe = () => [el, ...el.children].forEach((c) => resized.observe(c));
    observe();
    const changed = new MutationObserver(() => {
      observe();
      check();
    });
    changed.observe(el, { childList: true, subtree: true });
    return () => {
      el.removeEventListener("scroll", check);
      resized.disconnect();
      changed.disconnect();
    };
  }, []);
  return [ref, more];
}

/**
 * The aircraft moving now, as in the night ops mock's ACTIVE MOVEMENTS: callsign, type, what it is
 * doing, a state tag and speed, each row selecting its flight. `movements` is every moving aircraft:
 * the first few rows show until the footer's "+ N more moving" expands the list to all of them. The list
 * only: the column's tabbed panel places it and folds it, and `onChosen` lets it fold again on phones,
 * to show the flight.
 */
export function Movements({ movements, onSelect, onChosen, filtered = false, readout = "ready" }: { movements: MovementsData | null; onSelect: (id: string) => void; onChosen: () => void; filtered?: boolean; readout?: TrafficReadout }) {
  const [expanded, setExpanded] = useState(false);
  const [rowsRef, moreBelow] = useMoreBelow<HTMLUListElement>();
  if (!movements) return null;
  const { rows, more, atGates } = cutMovements(movements, expanded ? Infinity : MOVEMENT_ROWS);
  // No traffic at all (a fixture asked for at another airport, or an empty sky): one plain line, not a "0 at gates" pill.
  if (rows.length === 0 && more === 0 && atGates === 0) {
    return (
      <section aria-label="Active movements" className="movements flex min-h-0 flex-col">
        <p id="movements-list" className={`rounded-xl bg-surface px-3 py-2.5 text-[13px] text-ink-2 ${RING}`}>
          {readoutNote(readout) ?? (filtered ? "No aircraft match the filters." : "No aircraft moving or at the gates.")}
        </p>
      </section>
    );
  }
  const foot = movementsFoot(movements, expanded);
  // Expanded, the list asks for every moving aircraft: on phones and tablets the card steps aside for it (FlightCard).
  return (
    <section aria-label="Active movements" data-expanded={expanded || undefined} className="movements flex min-h-0 flex-col">
      <div id="movements-list" className="flex min-h-0 w-full flex-col gap-1.5">
        <ul ref={rowsRef} id="movements-rows" data-more-below={moreBelow || undefined} className={`flex min-h-0 flex-col gap-1.5 overflow-y-auto ${FADE_BELOW}`}>
          {rows.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                aria-pressed={r.selected}
                onClick={() => {
                  onSelect(r.id);
                  onChosen();
                }}
                className={`grid min-h-11 w-full grid-cols-[4px_minmax(0,1fr)] overflow-hidden rounded-lg text-left ${
                  r.selected ? "bg-selected shadow-[0_0_0_1px_var(--color-selected-ring)]" : `bg-surface ${RING}`
                }`}
              >
                <span aria-hidden className={STATE_SWATCH[r.state]} />
                <span className="flex flex-col gap-0.5 px-3 py-2">
                  <span className="flex justify-between gap-3 text-sm font-semibold text-ink">
                    <span className="truncate">
                      {r.callsign}
                      {r.route && <span className="font-normal text-muted"> {r.route}</span>}
                    </span>
                    <span className={`shrink-0 ${STATE_INK[r.state]}`}>{r.tag}</span>
                  </span>
                  <span className="flex justify-between gap-3 text-xs text-muted">
                    <span className="truncate">{[r.type, r.phrase].filter(Boolean).join(" · ")}</span>
                    <span className="shrink-0 tabular-nums">{r.speed}</span>
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {(foot.toggle || foot.atGates) && (
          <p className="flex shrink-0 flex-wrap items-center gap-1.5 text-xs text-muted">
            {foot.toggle && (
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls="movements-rows"
                onClick={() => setExpanded(!expanded)}
                className={`min-h-11 rounded-md bg-surface px-2.5 font-semibold text-ink-2 hover:text-ink xl:min-h-7 ${RING}`}
              >
                {foot.toggle}
              </button>
            )}
            {foot.atGates && <span className={`rounded-md bg-surface px-2.5 py-1 ${RING}`}>{foot.atGates}</span>}
          </p>
        )}
      </div>
    </section>
  );
}

const EVENT_INK: Record<OpsBoardRow["events"][number]["kind"], string> = {
  seen: "text-muted",
  pushback: "text-badge-departing-ink",
  takeoff: "text-badge-departing-ink",
  landing: "text-badge-arriving-ink",
  in: "text-badge-arriving-ink",
};

type ColumnTab = "movements" | "pulse" | "board";

/** One name for each tab at every width: the tabs have their row to themselves (the view buttons' column at its end) down to 320 px. */
const COLUMN_TABS: { key: ColumnTab; label: string }[] = [
  { key: "movements", label: "Movements" },
  { key: "pulse", label: "Pulse" },
  { key: "board", label: "Board" },
];

/**
 * The column's lower panel: the active movements, the airport's pulse and the observed board, one at
 * a time behind a row of tabs, so the flight card above keeps its space. Open on wide screens; on
 * phones and tablets folded to its tabs at the top of the band, beside the view buttons, until one is
 * tapped (tapping the open one folds it again), and choosing a flight from the list folds it, to show
 * the flight. Arrow keys move between the tabs. `data-open` tells the card when to step aside.
 */
export function ColumnPanel({ movements, ops, onSelect, onMap, filtered = false, readout = "ready" }: { movements: MovementsData | null; ops: OpsView | null; onSelect: (id: string) => void; /** The map shows, and the column is hidden. */ onMap: boolean; filtered?: boolean; readout?: TrafficReadout }) {
  const [tab, setTab] = useState<ColumnTab>("movements");
  // null: the default for the screen (open on xl, folded below), until a tab is tapped.
  const [open, setOpen] = useState<boolean | null>(null);
  const wide = useMedia(WIDE);
  const shown = open ?? wide;
  const hasContent = !!movements || !!ops;
  useHeightLayer(hasContent && shown && !wide && !onMap, () => setOpen(false));
  if (!hasContent) return null;
  const choose = (next: ColumnTab) => {
    setOpen(!(next === tab && shown && !wide));
    setTab(next);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = COLUMN_TABS.findIndex((t) => t.key === tab);
    const to = e.key === "ArrowRight" ? (i + 1) % COLUMN_TABS.length : e.key === "ArrowLeft" ? (i + COLUMN_TABS.length - 1) % COLUMN_TABS.length : e.key === "Home" ? 0 : e.key === "End" ? COLUMN_TABS.length - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    setTab(COLUMN_TABS[to].key);
    setOpen(true);
    document.getElementById(`column-tab-${COLUMN_TABS[to].key}`)?.focus();
  };
  const count = movements ? movements.rows.length + movements.more : null;
  return (
    // Its own height on a wide screen, where the column scrolls (SideColumn); below, the space between the tabs and the card, its lists scrolling in it.
    <section aria-label="Traffic" data-open={shown} className="pointer-events-none flex min-h-0 flex-col items-start gap-1.5 *:pointer-events-auto xl:shrink-0 xl:items-stretch">
      <div role="tablist" aria-label="Traffic" onKeyDown={onKeyDown} className={`flex shrink-0 gap-0.5 rounded-full bg-surface p-1 @max-[20rem]/page:max-w-[calc(100%-56px)] @max-[20rem]/page:gap-0 @max-[20rem]/page:p-[4px] ${RAISED}`}>
        {COLUMN_TABS.map((t) => {
          const on = t.key === tab;
          return (
            <button
              key={t.key}
              id={`column-tab-${t.key}`}
              type="button"
              role="tab"
              aria-selected={on}
              aria-controls="column-tabpanel"
              tabIndex={on ? 0 : -1}
              onClick={() => choose(t.key)}
              // Filled only while its panel shows: folded on a phone, the selected tab is the one a tap opens, not an open one.
              className={`flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-full px-3 text-[13px] font-semibold @max-[24rem]/page:gap-1 @max-[24rem]/page:px-2 @max-[20rem]/page:min-w-[44px] @max-[20rem]/page:flex-auto @max-[20rem]/page:px-[5px] @max-[20rem]/page:text-[length:min(13px,4vw)] xl:min-h-8 ${on && shown ? "bg-accent text-on-accent" : "bg-transparent text-ink-2"}`}
            >
              {t.label}
              {t.key === "movements" && !!count && <span className="tabular-nums opacity-80 @max-[20rem]/page:hidden">{count}</span>}
            </button>
          );
        })}
      </div>
      <div id="column-tabpanel" role="tabpanel" aria-labelledby={`column-tab-${tab}`} className={`${shown ? "flex" : "hidden"} min-h-0 w-full max-w-sm flex-col xl:max-w-none`}>
        {tab === "movements" ? (
          <Movements
            movements={movements}
            filtered={filtered}
            readout={readout}
            onSelect={onSelect}
            onChosen={() => {
              if (!wide) setOpen(false);
            }}
          />
        ) : ops ? (
          tab === "pulse" ? (
            <PulseNow ops={ops} />
          ) : (
            <Board ops={ops} filtered={filtered} readout={readout} />
          )
        ) : null}
      </div>
    </section>
  );
}

/** The airport's pulse now: the runways in use with their hold queues, and this hour's movements and taxi times. */
function PulseNow({ ops }: { ops: OpsView }) {
  const [panelRef, moreBelow] = useMoreBelow<HTMLDivElement>();
  const figures: [string, string, string][] = [
    ["Arrivals", String(ops.arrivals), "Landings watched this hour"],
    ["Departures", String(ops.departures), "Takeoffs watched this hour"],
    ["Taxi out", ops.taxiOut ?? "—", "Median, pushback to takeoff"],
    ["Taxi in", ops.taxiIn ?? "—", "Median, landing to gate"],
  ];
  return (
    <div ref={panelRef} data-pulse data-more-below={moreBelow || undefined} className={`flex min-h-0 flex-col gap-2.5 overflow-y-auto rounded-xl bg-surface p-3 ${FADE_BELOW} ${RING}`}>
      <p className="flex justify-between text-[11px] text-muted">
        <span>Runways in use</span>
        <span>
          measured since <time className="font-semibold">{ops.since}</time>
        </span>
      </p>
      <ul aria-label="Runways in use" className="flex flex-col gap-0.5">
        {ops.runways.length === 0 && <li className="text-[13px] text-muted">No runway seen in use yet.</li>}
        {ops.runways.map((r) => (
          <li key={r.runway} className="grid grid-cols-[4px_2.4rem_minmax(0,1fr)_auto] items-center gap-2 text-[13px] leading-5">
            <span aria-hidden className={`h-4 rounded-sm ${/Arrivals/.test(r.role) ? "bg-arriving" : "bg-departing"}`} />
            <strong className="font-bold text-ink tabular-nums">{r.runway}</strong>
            <span className="truncate text-muted">{r.role}</span>
            <span className="text-right text-xs text-ink-2 tabular-nums">
              {/Departures/.test(r.role) ? [r.holding ? `${r.holding} holding` : "", r.taxiingOut ? `${r.taxiingOut} taxiing` : ""].filter(Boolean).join(" · ") || "No queue" : ""}
            </span>
          </li>
        ))}
      </ul>
      <dl aria-label="This hour" className="grid grid-cols-4 gap-2 border-t border-hairline pt-2.5">
        {figures.map(([label, value, note]) => (
          <div key={label} title={note} className="flex flex-col">
            <dt className="text-[11px] text-muted">{label}</dt>
            <dd className="text-[15px] font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** The observed board: what each flight was seen to do and when, the latest news first. */
function Board({ ops, filtered, readout }: { ops: OpsView; filtered: boolean; readout: TrafficReadout }) {
  const [listRef, moreBelow] = useMoreBelow<HTMLOListElement>();
  const empty = readoutNote(readout) ?? (filtered ? "No flight on the board matches the filters." : null);
  if (empty && ops.board.length === 0) {
    return (
      <p data-board className={`rounded-xl bg-surface px-3 py-2.5 text-[13px] text-ink-2 ${RING}`}>
        {empty}
      </p>
    );
  }
  return (
    // It runs to the flight card's edge, its last row cut there on a phone: the fade says the rest is a scroll away.
    <ol ref={listRef} data-board data-more-below={moreBelow || undefined} aria-label="Observed board" className={`flex min-h-0 flex-col gap-1.5 overflow-y-auto ${FADE_BELOW}`}>
      {ops.board.map((f) => (
        <li key={f.id} className={`flex flex-col gap-0.5 rounded-lg bg-surface px-3 py-2 ${RING}`}>
          <span className="text-sm font-semibold text-ink">{f.callsign}</span>
          {f.events.map((e, i) => (
            <span key={i} className="flex gap-2 text-xs">
              <time className="shrink-0 text-muted tabular-nums">{e.time}</time>
              <span className={EVENT_INK[e.kind]}>{e.text}</span>
            </span>
          ))}
        </li>
      ))}
    </ol>
  );
}

/** The state colours' key. Under 24rem its one line is wider than the screen, so it wraps into two, centred, across the width. */
export function Legend() {
  return (
    <ul
      className={`absolute bottom-19 left-1/2 flex max-xl:short:hidden -translate-x-1/2 gap-3 whitespace-nowrap rounded-xl bg-surface px-3.5 py-2.5 text-xs text-ink-2 @max-[24rem]/page:inset-x-4 @max-[24rem]/page:translate-x-0 @max-[24rem]/page:flex-wrap @max-[24rem]/page:justify-center @max-[24rem]/page:gap-x-3 @max-[24rem]/page:gap-y-1 @max-[24rem]/page:py-2 xl:bottom-8 xl:left-8 xl:translate-x-0 xl:gap-4 xl:px-4 xl:py-3 xl:text-[13px] ${RING}`}
    >
      {(Object.keys(STATE_LABEL) as FlightState[]).map((state) => (
        <li key={state} className="flex items-center gap-1.5">
          <span aria-hidden className={`h-[7px] w-[18px] rounded ${STATE_SWATCH[state]}`} />
          {STATE_LABEL[state]}
        </li>
      ))}
    </ul>
  );
}

/**
 * Where the data comes from: adsb.lol's data is ODbL, which asks for attribution, and adsb.fi asks
 * for a citation with a link to its home page. The airport layouts are OpenStreetMap's, also ODbL,
 * which asks for the "OpenStreetMap contributors" credit with a link to its copyright page. A quiet
 * line along the foot of both views, under the time bar and the map style, in the look of the map's
 * own credit line (globals.css). On a phone the labels drop and OpenStreetMap takes its short
 * credit form, so the line stays one line inside the width.
 */
export function DataCredit() {
  // The text is 10 px, so each link's hit area is a pseudo-element grown past it, to 24 px or more each way (WCAG 2.5.8): it changes nothing that is drawn.
  // On a phone the line is 2 px off the foot of the page and 2 px under the time bar, whose controls start 4 px inside it: the area stops 4 px above the line and takes the rest of its height from below.
  const link = "relative hover:underline focus-visible:underline after:absolute after:-inset-x-1 after:-top-1 after:-bottom-2 after:content-['']";
  return (
    <p className="absolute bottom-0.5 right-4 whitespace-nowrap rounded bg-surface px-1.5 text-[10px] leading-3 text-label xl:bottom-2 xl:right-8">
      <span className="hidden sm:inline">Flight data: </span>
      <a href="https://adsb.lol" target="_blank" rel="noreferrer" className={link}>
        adsb.lol
      </a>{" "}
      (ODbL) &middot;{" "}
      <a href="https://adsb.fi" target="_blank" rel="noreferrer" className={link}>
        adsb.fi
      </a>{" "}
      &middot; <span className="hidden sm:inline">Airports: </span>&copy;{" "}
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className={link}>
        OpenStreetMap<span className="hidden sm:inline"> contributors</span>
      </a>
    </p>
  );
}

/** Where the replay is, for the time bar: seconds since the page's first snapshot, out of how many there are. */
export interface TimeBarReplay {
  live: boolean;
  rate: ReplayRate;
  position: number;
  span: number;
  /** The clock time the history starts at, "21:40". */
  since: string;
}

const RATES: ReplayRate[] = [10, 30];

/**
 * The time bar's type on a page narrower than 23rem, where there is no track to give way: no larger than the page's
 * width has room for, so with the reader's text enlarged the bar still ends inside the screen. Its controls keep 44 px
 * there, in pixels, and the gaps and paddings round them are pixels too. A page's width in rem (@container, on `main`)
 * counts the reader's own text size, which a media query in rem does not once the page has set it.
 */
const NARROW_TYPE = "@max-[23rem]/page:text-[length:min(0.875rem,4.4vw)]";

/** The stacked layout on the world map: a control sits in the row at the foot, just above the time bar (globals.css lifts the map's credit above it). */
const MAP_FOOT = "max-xl:in-data-on-map:top-auto max-xl:in-data-on-map:bottom-19";

/** The feed's status when the page is rendered on the server: nothing known yet, so LIVE. */
const SERVER_FEED: FeedStatus = { ageS: null, failed: false };

/** What a screen reader hears for each state, said once as it changes rather than every second the age counts. */
const SPOKEN: Record<LiveState, string> = { fresh: "LIVE", stale: "LIVE, feed delayed", offline: "Offline", replay: "LIVE" };

/**
 * The LIVE dot and its label, which carry the feed's state: green with a slow pulse while the data is
 * current, orange with the age once it is late, red and steady when it is offline, grey while replaying.
 * The pulse stops under reduced motion (globals.css).
 */
/** The channel's feed status as React state, counting its age every second. */
function useFeedStatus(channel: FeedChannel): FeedStatus {
  return useSyncExternalStore(watchFeed, () => currentFeedStatus(channel), () => SERVER_FEED);
}

/**
 * What the counts and lists have to go on, from the airport's feed status. The status changes every second (its age counts up), and the page
 * only needs the three-way answer: subscribed to that, a string, the page re-renders when the answer changes and not each second.
 */
export function useTrafficReadout(heard: boolean, tracked: number): TrafficReadout {
  return useSyncExternalStore(watchFeed, () => trafficReadout({ heard, tracked }, currentFeedStatus("airport")), () => trafficReadout({ heard, tracked }, SERVER_FEED));
}

function LiveButton({ live, onLive, className, channel }: { live: boolean; onLive?: () => void; className: string; channel: FeedChannel }) {
  const { state, label, age } = liveDot(useFeedStatus(channel), !live);
  // Pressed, the chip is the live colour only while the feed is current: a late or offline label in green would contradict its dot.
  const pressed = state === "fresh" ? "bg-chip text-chip-ink" : "bg-selected text-ink";
  return (
    <button type="button" aria-pressed={live} onClick={onLive} className={`${className} flex shrink-0 items-center font-semibold ${live ? pressed : "text-ink-2"}`}>
      <span data-live={state} className="flex items-center gap-2 @max-[23rem]/page:gap-[6px]">
        <span aria-hidden className="live-dot size-[7px] shrink-0 rounded-full" />
        {/* With no room beside it, a late feed's age goes under LIVE, where the bar has the height for it. */}
        <span aria-hidden className={`whitespace-nowrap tabular-nums ${age ? "@max-[23rem]/page:flex @max-[23rem]/page:flex-col @max-[23rem]/page:leading-tight" : ""}`}>
          {age ? "LIVE" : label}
          {age && <span className="@max-[23rem]/page:hidden"> · </span>}
          {age && <span>{age}</span>}
        </span>
        <span aria-live="polite" className="sr-only">
          {SPOKEN[state]}
        </span>
      </span>
    </button>
  );
}
const IDLE = "Replay builds up while the page is open";

/**
 * LIVE, the replay speeds and a scrubber over everything since the page opened. LIVE is pressed while
 * the picture is live; a speed while it plays at that speed; neither while a scrubbed-to moment plays
 * in real time.
 */
export function TimeBar({
  clock,
  zone = "",
  replay,
  onLive,
  onRate,
  onSeek,
  liveOnly = false,
  share,
}: {
  clock: string;
  /** The clock's time zone, "EDT": the airport's own, which need not be the reader's. */
  zone?: string;
  replay?: TimeBarReplay | null;
  /** On the world map: the replay is the diorama's, so only LIVE and the clock are shown. */
  liveOnly?: boolean;
  onLive?: () => void;
  onRate?: (rate: ReplayRate) => void;
  /** Seconds since the page's first snapshot. */
  onSeek?: (position: number) => void;
  /** The share button, at the bar's end. */
  share?: ReactNode;
}) {
  const live = replay?.live ?? true;
  // Nothing to scrub yet: the page has just opened, or shows a frozen moment.
  const idle = !replay || replay.span < 1;
  const chip = `min-h-11 min-w-11 rounded-[10px] px-2.5 text-sm @max-[26rem]/page:px-2 ${NARROW_TYPE} @max-[23rem]/page:min-w-[44px] @max-[23rem]/page:px-[5px] @max-[19rem]/page:px-1 sm:px-3 xl:min-h-10 min-[90rem]:px-4`;
  return (
    <div
      data-map-foot
      className={`absolute inset-x-4 bottom-4 flex items-center gap-1 rounded-[14px] bg-surface p-1 @max-[23rem]/page:gap-[3px] @max-[19rem]/page:inset-x-[min(1rem,2.5vw)] @max-[19rem]/page:gap-[2px] @max-[19rem]/page:px-[4px] xl:inset-x-auto xl:bottom-8 xl:left-1/2 xl:-translate-x-1/2 ${liveOnly ? "max-xl:right-auto" : ""} ${RING}`}
    >
      {/* On the map the dot is the map's region reads; in the diorama, the airport's feed. */}
      <LiveButton live={live} onLive={onLive} className={chip} channel={liveOnly ? "map" : "airport"} />
      {/* With nothing to replay yet the speeds are off for the slider's reason, said on a wrapper as well: a disabled button shows no tooltip of its own in every browser. */}
      {!liveOnly && (
        <span title={idle ? IDLE : undefined} className="flex shrink-0 gap-1 @max-[23rem]/page:gap-[3px] @max-[19rem]/page:gap-[2px]">
          {RATES.map((rate) => {
            const on = !live && replay?.rate === rate;
            return (
              <button
                key={rate}
                type="button"
                aria-pressed={on}
                disabled={idle}
                title={idle ? IDLE : `Replay at ${rate} times speed`}
                onClick={() => onRate?.(rate)}
                className={`${chip} shrink-0 disabled:cursor-not-allowed disabled:opacity-50 ${on ? "bg-chip font-semibold text-chip-ink" : "font-medium text-ink-2"}`}
              >
                {rate}x
              </button>
            );
          })}
        </span>
      )}
      {/* A phone narrower than 23rem has no room for a track (the bar's other controls take it all at 44 px), so it keeps the rate chips and LIVE, which replay and return; from 23rem the track has 60 px or more while the feed is current. The title sits on a wrapper as well: a disabled input shows no tooltip of its own. The track is short at 1280, where the bar, centred, has the legend on its left: "LIVE · 27 s" and the night theme's wider type leave the two 9 px apart at least. From 90rem it is 200 px, which with "LIVE · 27 s" still clears the legend by 16 px (the breakpoint is in rem so it sorts after xl's and wins). */}
      <span title={idle ? IDLE : `Since ${replay!.since}`} className={`mx-1 min-w-0 flex-1 @max-[23rem]/page:hidden sm:mx-2 xl:w-[100px] xl:flex-none min-[90rem]:w-[200px] ${liveOnly ? "hidden" : "flex"}`}>
        <input
          type="range"
          aria-label={idle ? "Replay since the page opened" : `Replay since the page opened at ${replay!.since}`}
          aria-valuetext={idle ? IDLE : clock}
          aria-disabled={idle}
          title={idle ? IDLE : undefined}
          min={0}
          max={idle ? 1 : Math.round(replay!.span)}
          step={1}
          // Idle, the thumb rests at the live end.
          value={idle ? 1 : Math.round(live ? replay!.span : replay!.position)}
          disabled={idle}
          onChange={(e) => onSeek?.(Number(e.currentTarget.value))}
          className="h-11 w-full min-w-0 cursor-pointer accent-ink xl:h-10 disabled:cursor-not-allowed disabled:accent-muted disabled:opacity-50"
        />
      </span>
      <div aria-hidden className={`h-6 w-px shrink-0 bg-hairline @max-[26rem]/page:hidden ${liveOnly ? "ml-1" : ""}`} />
      {/* On a phone the zone sits under the time, so naming it costs the scrubber none of its width; under 22rem it is only read out. */}
      <time title={zone ? `Local time at the airport (${zone})` : undefined} className={`flex shrink-0 flex-col items-center px-3 text-sm font-semibold leading-tight tabular-nums @max-[26rem]/page:px-2 ${NARROW_TYPE} @max-[23rem]/page:px-[5px] @max-[19rem]/page:px-[2px] sm:flex-row sm:items-baseline sm:gap-1 xl:px-3.5`}>
        <span>{clock}</span>
        {zone && (
          <>
            {" "}
            <span className="text-[11px] font-medium leading-none text-muted @max-[22rem]/page:sr-only">{zone}</span>
          </>
        )}
      </time>
      {share}
    </div>
  );
}

const THEME_OPTIONS: { key: ThemeKey; label: string; short?: string }[] = [
  { key: "light", label: "Light" },
  { key: "dark", label: "Dark" },
  // On a phone narrower than 24rem the night theme's mono type leaves the wind chip 11 px or less beside the full word on the row they share (aria-label keeps the name).
  { key: "satellite", label: "Satellite", short: "Sat" },
];

const MENU_HEADING = "px-3.5 pb-0.5 pt-1.5 text-[11px] font-medium text-muted";
const menuOption = (on: boolean) => `flex min-h-11 items-center justify-between gap-2 rounded-xl px-3.5 text-left text-sm font-semibold ${on ? "bg-accent text-on-accent" : "text-ink-2 hover:bg-well"}`;

const GRAPHICS_LABELS: Record<GraphicsChoice, string> = { auto: "Auto", low: "Low", medium: "Medium", high: "High" };

interface GraphicsProps {
  quality: GraphicsState;
  onQuality: (choice: GraphicsChoice) => void;
}

/** What to spend on drawing: Auto, with the tier it has come to, or a tier picked by hand. Two to a row, or one where the text is large for the menu. */
function GraphicsChoices({ quality, onQuality, className = "" }: GraphicsProps & { className?: string }) {
  const now = GRAPHICS_LABELS[quality.tier];
  return (
    <div role="group" aria-label="Graphics" className={className}>
      <p aria-hidden className={MENU_HEADING}>
        Graphics{quality.choice === "auto" ? ` (now ${now})` : ""}
      </p>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(5.5rem,100%),1fr))] gap-0.5">
        {GRAPHICS_CHOICES.map((choice) => (
          <button key={choice} type="button" aria-pressed={choice === quality.choice} aria-label={choice === "auto" && choice === quality.choice ? `Auto, now ${now}` : undefined} onClick={() => onQuality(choice)} className={menuOption(choice === quality.choice)}>
            {GRAPHICS_LABELS[choice]}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The graphics choice beside ThemeSwitch, where the styles are in no menu it could stand in. */
function GraphicsMenu({ quality, onQuality }: GraphicsProps) {
  const { open, setOpen, buttonRef, rootProps } = usePopover();
  const panelId = useId();
  const name = `Graphics: ${GRAPHICS_LABELS[quality.choice]}`;
  return (
    <div {...rootProps} className="relative">
      <button ref={buttonRef} type="button" aria-expanded={open} aria-controls={open ? panelId : undefined} aria-label={name} title={name} onClick={() => setOpen(!open)} className={`flex size-11 items-center justify-center rounded-full bg-surface text-ink-2 ${RAISED}`}>
        <svg aria-hidden viewBox="0 0 16 16" className="size-[18px]">
          <path d="M2 4.5h6.5M12.5 4.5H14M2 11.5h1.5M7.5 11.5H14M10.5 2.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4ZM5.5 9.5a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <div id={panelId} className={`popover-panel absolute left-0 z-50 w-56 rounded-2xl bg-surface p-1 xl:bottom-full xl:mb-2 max-xl:top-full max-xl:mt-2 max-xl:in-data-on-map:top-auto max-xl:in-data-on-map:bottom-full max-xl:in-data-on-map:mb-2 ${RAISED}`}>
          <GraphicsChoices
            quality={quality}
            onQuality={(choice) => {
              onQuality(choice);
              setOpen(false);
              buttonRef.current?.focus();
            }}
          />
        </div>
      )}
    </div>
  );
}

/**
 * The map style folded into one button, in the view column on phones and tablets, where a row of three
 * named buttons cost the model room. It names the style it is on and opens a menu of the three; on the
 * world map, at the foot, the menu opens upward. Under the styles is the graphics choice. In a diorama it holds the camera too (`camera`), above the
 * styles: the platform's picker beside the tabs left them too little room at 320 px.
 */
export function MapStyleMenu({ theme, onChange, quality, onQuality, up = false, camera }: GraphicsProps & { theme: ThemeKey; onChange: (theme: ThemeKey) => void; up?: boolean; camera?: CameraProps }) {
  const { open, setOpen, buttonRef, rootProps } = usePopover();
  // On a short screen the menu scrolls: its foot fades while there is more below.
  const [listRef, moreBelow] = useMoreBelow<HTMLDivElement>();
  const current = THEME_OPTIONS.find((o) => o.key === theme) ?? THEME_OPTIONS[0];
  const view = camera ? CAMERA_OPTIONS.find((o) => o.key === camera.camera) : undefined;
  const name = view ? `Camera and map style: ${view.label}, ${current.label}` : `Map style: ${current.label}`;
  const choose = (pick: () => void) => {
    pick();
    setOpen(false);
    buttonRef.current?.focus();
  };
  return (
    <div {...rootProps} className="relative xl:hidden">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls="atc-map-style"
        aria-label={name}
        title={camera ? "Camera and map style" : "Map style"}
        onClick={() => setOpen(!open)}
        className={`flex size-[52px] items-center justify-center rounded-full bg-surface text-ink-2 ${RAISED}`}
      >
        <svg aria-hidden viewBox="0 0 16 16" className="size-[18px]">
          <path d="M8 2 1.5 5.5 8 9l6.5-3.5L8 2ZM1.5 8.5 8 12l6.5-3.5M1.5 11.5 8 15l6.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        // In the column at the right edge the menu hangs left from the button; on the map's foot row, right from it.
        // 13.5rem is the time bar and the buttons this opens over; 52 px the header's room above it.
        <div id="atc-map-style" className={`absolute z-50 flex max-h-[calc(100dvh-13.5rem-52px)] flex-col rounded-2xl bg-surface ${camera ? "right-0 w-[min(14rem,calc(100vw-2rem))]" : "left-0 w-[min(14rem,calc(100vw-2rem))]"} ${up ? "bottom-full mb-2" : "top-full mt-2"} ${RAISED}`}>
          {/* The rows scroll and fade on their own, so the surface behind them stays whole. */}
          <div ref={listRef} data-more-below={moreBelow || undefined} className={`flex min-h-0 flex-col gap-1 overflow-y-auto rounded-2xl p-1 ${FADE_BELOW}`}>
            {camera && (
              <div role="group" aria-label="Camera" className="flex flex-col gap-0.5">
                <p aria-hidden className={MENU_HEADING}>
                  Camera
                </p>
                {CAMERA_OPTIONS.map(({ key, label, unavailable }) => {
                  const off = !camera.available.includes(key);
                  return (
                    <button key={key} type="button" aria-pressed={key === camera.camera} disabled={off} onClick={() => choose(() => camera.onChange(key))} className={`${menuOption(key === camera.camera)} disabled:cursor-not-allowed disabled:hover:bg-transparent`}>
                      {/* A phone has no tooltip for why a view is off, so the reason is in the row. */}
                      <span className="flex flex-col py-1.5">
                        <span className={off ? "text-muted" : undefined}>{label}</span>
                        {off && <span className="text-xs font-normal leading-4 text-muted">{unavailable}</span>}
                      </span>
                      {key === camera.camera && CHECK}
                    </button>
                  );
                })}
              </div>
            )}
            <div role="group" aria-label="Map style" className={`flex flex-col gap-0.5 ${camera ? "border-t border-hairline pt-1" : ""}`}>
              {camera && (
                <p aria-hidden className={MENU_HEADING}>
                  Map style
                </p>
              )}
              {THEME_OPTIONS.map(({ key, label }) => (
                <button key={key} type="button" aria-pressed={key === theme} onClick={() => choose(() => onChange(key))} className={menuOption(key === theme)}>
                  {label}
                  {key === theme && CHECK}
                </button>
              ))}
            </div>
            <GraphicsChoices quality={quality} onQuality={(choice) => choose(() => onQuality(choice))} className="border-t border-hairline pt-1" />
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Picks the map's style: the same model in another light. At the bottom right on wide screens and beside
 * the wind on a short landscape window, so the page renders it twice, `className` showing each copy only
 * in its own layout, and the keyboard reaches it where it is seen in both. Phones and tablets have
 * MapStyleMenu in the view row instead. The graphics choice is a button beside it.
 */
export function ThemeSwitch({ theme, onChange, quality, onQuality, className }: GraphicsProps & { theme: ThemeKey; onChange: (theme: ThemeKey) => void; className: string }) {
  return (
    <div className={`theme-switch absolute right-4 top-46 flex items-center gap-2 xl:bottom-8 xl:right-8 xl:top-auto ${MAP_FOOT} ${className}`}>
      <GraphicsMenu quality={quality} onQuality={onQuality} />
      <div data-map-foot role="group" aria-label="Map style" className={`flex gap-1 rounded-full bg-surface p-1 ${RAISED}`}>
        {THEME_OPTIONS.map(({ key, label, short }) => (
          <button
            key={key}
            type="button"
            aria-label={short ? label : undefined}
            aria-pressed={key === theme}
            onClick={() => onChange(key)}
            className={`min-h-11 min-w-11 rounded-full px-2 text-[13px] font-semibold min-[400px]:px-3 min-[400px]:text-sm xl:min-h-9 xl:px-4 ${key === theme ? "bg-accent text-on-accent" : "bg-transparent text-ink-2"}`}
          >
            {short ? (
              <>
                <span className="@min-[24rem]/page:hidden">
                  {short}
                </span>
                <span className="@max-[24rem]/page:hidden">
                  {label}
                </span>
              </>
            ) : (
              label
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
