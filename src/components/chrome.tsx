import { type KeyboardEvent, type ReactNode, useCallback, useState, useSyncExternalStore } from "react";
import type { FlightState } from "@/lib/aircraft-state";
import { currentFeedStatus, type FeedChannel, type FeedStatus, liveDot, type LiveState, readoutNote, type TrafficReadout, trafficReadout, watchFeed } from "@/lib/feed-health";
import { cutMovements, MOVEMENT_ROWS, type Movements as MovementsData, movementsFoot } from "@/lib/movements";
import type { OpsBoardRow, OpsView } from "@/lib/path-pulse";
import { GRAPHICS_CHOICES, type GraphicsChoice, type GraphicsState } from "@/lib/graphics";
import type { ReplayRate } from "@/lib/replay";
import type { ThemeKey } from "@/lib/scene/theme";
import { RING } from "./shadows";

/**
 * The parts of the UI around the model, in the light, dark (night ops) and satellite themes, which the Sheet
 * (sheet.tsx) and its menu hold. Every colour is a token from globals.css, so the theme switches them all at once.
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

export const STATE_BADGE: Record<FlightState, string> = {
  arriving: "bg-badge-arriving text-badge-arriving-ink",
  departing: "bg-badge-departing text-badge-departing-ink",
  taxiing: "bg-badge-taxiing text-badge-taxiing-ink",
  parked: "bg-badge-parked text-badge-parked-ink",
};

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

export const STATE_INK: Record<FlightState, string> = {
  arriving: "text-badge-arriving-ink",
  departing: "text-badge-departing-ink",
  taxiing: "text-badge-taxiing-ink",
  parked: "text-badge-parked-ink",
};

/** The fade at the foot of a scrolling list while more of it is below: it reads as more to scroll to, where a row cut through the middle reads as clipped. */
export const FADE_BELOW = "data-more-below:[mask-image:linear-gradient(to_bottom,black_calc(100%-2.5rem),transparent)]";

/**
 * Whether a scrolling list has more below what shows, for FADE_BELOW: set on the list as `data-more-below`, and
 * gone at the end of a scroll and on a list that fits, so its last row is never left dimmed.
 */
export function useMoreBelow<T extends HTMLElement>(): [(el: T | null) => (() => void) | undefined, boolean] {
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
 * the first few rows show until the footer's "+ N more moving" expands the list to all of them.
 */
export function Movements({ movements, expanded, onExpand, onSelect, filtered = false, readout = "ready" }: { movements: MovementsData | null; expanded: boolean; onExpand: (expanded: boolean) => void; onSelect: (id: string) => void; filtered?: boolean; readout?: TrafficReadout }) {
  if (!movements) return null;
  const { rows, more, atGates } = cutMovements(movements, expanded ? Infinity : MOVEMENT_ROWS);
  // No traffic at all (a fixture asked for at another airport, or an empty sky): one plain line, not a "0 at gates" pill.
  if (rows.length === 0 && more === 0 && atGates === 0) {
    return (
      <section aria-label="Active movements" className="movements flex min-h-0 flex-col">
        <p id="movements-list" className={`rounded-md bg-surface px-3 py-2.5 text-[13px] text-ink-2 ${RING}`}>
          {readoutNote(readout) ?? (filtered ? "No aircraft match the filters." : "No aircraft moving or at the gates.")}
        </p>
      </section>
    );
  }
  const foot = movementsFoot(movements, expanded);
  return (
    <section aria-label="Active movements" data-expanded={expanded || undefined} className="movements flex min-h-0 flex-col">
      <div id="movements-list" className="flex min-h-0 w-full flex-col gap-1.5">
        <ul id="movements-rows" className="flex flex-col gap-1.5">
          {rows.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                data-row={r.id}
                aria-pressed={r.selected}
                onClick={() => onSelect(r.id)}
                className={`grid min-h-11 w-full grid-cols-[4px_minmax(0,1fr)] overflow-hidden rounded-md text-left ${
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
                onClick={() => onExpand(!expanded)}
                className={`min-h-[44px] rounded-full bg-surface px-2.5 font-semibold text-ink-2 hover:text-ink ${RING}`}
              >
                {foot.toggle}
              </button>
            )}
            {foot.atGates && <span className={`rounded-full bg-surface px-2.5 py-1 ${RING}`}>{foot.atGates}</span>}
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

/** Where the reader left the airport's traffic: its tab, and whether the movements are unfolded. A card, search or the menu over it does not lose that. */
export interface ColumnState {
  tab: ColumnTab;
  expanded: boolean;
}
export const COLUMN_START: ColumnState = { tab: "movements", expanded: false };

export interface ColumnProps {
  movements: MovementsData | null;
  ops: OpsView | null;
  column: ColumnState;
  onColumn: (column: ColumnState) => void;
  onSelect: (id: string) => void;
  filtered?: boolean;
  readout?: TrafficReadout;
}

const COLUMN_TABS: { key: ColumnTab; label: string }[] = [
  { key: "movements", label: "Movements" },
  { key: "pulse", label: "Pulse" },
  { key: "board", label: "Board" },
];

/**
 * The airport's traffic in the Sheet: the active movements, the airport's pulse and the observed board, one at a
 * time behind a row of tabs, which stays at the top of the Sheet's list. Arrow keys move between the tabs.
 */
export function ColumnPanel({ movements, ops, column, onColumn, onSelect, filtered = false, readout = "ready" }: ColumnProps) {
  const { tab, expanded } = column;
  const setTab = (next: ColumnTab) => onColumn({ ...column, tab: next });
  if (!movements && !ops) return null;
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = COLUMN_TABS.findIndex((t) => t.key === tab);
    const to = e.key === "ArrowRight" ? (i + 1) % COLUMN_TABS.length : e.key === "ArrowLeft" ? (i + COLUMN_TABS.length - 1) % COLUMN_TABS.length : e.key === "Home" ? 0 : e.key === "End" ? COLUMN_TABS.length - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    setTab(COLUMN_TABS[to].key);
    document.getElementById(`column-tab-${COLUMN_TABS[to].key}`)?.focus();
  };
  const count = movements ? movements.rows.length + movements.more : null;
  return (
    <section aria-label="Traffic" className="flex flex-col gap-2">
      <div className="sticky top-0 z-10 -mx-1 bg-surface px-1 pb-1 in-data-[theme=satellite]:bg-(--sheet)">
        <div role="tablist" aria-label="Traffic" onKeyDown={onKeyDown} className="flex gap-0.5 rounded-full bg-well">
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
                onClick={() => setTab(t.key)}
                className={`flex min-h-[44px] min-w-[44px] flex-auto items-center justify-center gap-1.5 rounded-full px-3 text-[15px] font-semibold @max-[24rem]/page:gap-1 @max-[24rem]/page:px-[6px] @max-[24rem]/page:text-[length:min(0.875rem,4vw)] ${on ? "bg-accent text-on-accent" : "bg-transparent text-ink-2"}`}
              >
                {t.label}
                {t.key === "movements" && !!count && <span className="tabular-nums opacity-80 @max-[20rem]/page:hidden">{count}</span>}
              </button>
            );
          })}
        </div>
      </div>
      <div id="column-tabpanel" role="tabpanel" aria-labelledby={`column-tab-${tab}`} className="flex flex-col">
        {tab === "movements" ? (
          <Movements movements={movements} expanded={expanded} onExpand={(next) => onColumn({ ...column, expanded: next })} filtered={filtered} readout={readout} onSelect={onSelect} />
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
  const figures: [string, string, string][] = [
    ["Arrivals", String(ops.arrivals), "Landings watched this hour"],
    ["Departures", String(ops.departures), "Takeoffs watched this hour"],
    ["Taxi out", ops.taxiOut ?? "—", "Median, pushback to takeoff"],
    ["Taxi in", ops.taxiIn ?? "—", "Median, landing to gate"],
  ];
  return (
    <div data-pulse className={`flex flex-col gap-2.5 rounded-md p-3 ${RING}`}>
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
            <span aria-hidden className={`h-4 rounded-xs ${/Arrivals/.test(r.role) ? "bg-arriving" : "bg-departing"}`} />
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
  const empty = readoutNote(readout) ?? (filtered ? "No flight on the board matches the filters." : null);
  if (empty && ops.board.length === 0) {
    return (
      <p data-board className={`rounded-md bg-surface px-3 py-2.5 text-[13px] text-ink-2 ${RING}`}>
        {empty}
      </p>
    );
  }
  return (
    <ol data-board aria-label="Observed board" className="flex flex-col gap-1.5">
      {ops.board.map((f) => (
        <li key={f.id} className={`flex flex-col gap-0.5 rounded-md bg-surface px-3 py-2 ${RING}`}>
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

/** The state colours' key, in the menu. */
export function Legend() {
  return (
    <ul data-legend aria-label="Color key" className="flex flex-wrap gap-x-4 gap-y-2 text-sm text-ink-2">
      {(Object.keys(STATE_LABEL) as FlightState[]).map((state) => (
        <li key={state} className="flex items-center gap-1.5">
          <span aria-hidden className={`h-[7px] w-[18px] rounded-xs ${STATE_SWATCH[state]}`} />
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
 * line on the map above the Sheet, on both views, in the look of the map's
 * own credit line (globals.css). On a phone the labels drop and OpenStreetMap takes its short
 * credit form, so the line stays one line inside the width.
 */
export function DataCredit() {
  // The text is 10 px, so each link's hit area is a pseudo-element grown past it, to 24 px or more each way (WCAG 2.5.8): it changes nothing that is drawn.
  const link = "relative hover:underline focus-visible:underline after:absolute after:-inset-x-1 after:-top-1 after:-bottom-2 after:content-['']";
  return (
    <p className="w-fit whitespace-nowrap rounded-xs bg-surface px-1.5 text-[10px] leading-3 text-label">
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
  title = "",
  replay,
  onLive,
  onRate,
  onSeek,
  liveOnly = false,
  share,
}: {
  clock: string;
  /** The clock's time zone, "EDT": the reader's own on the world map, the airport's in a Diorama. */
  zone?: string;
  /** Whose time the clock is, "Local time at the airport (EDT)" or "Your local time (GMT)" (clockFace). */
  title?: string;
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
  const chip = `min-h-11 min-w-11 rounded-full px-2.5 text-sm @max-[26rem]/page:px-2 ${NARROW_TYPE} @max-[23rem]/page:min-w-[44px] @max-[23rem]/page:px-[5px] @max-[19rem]/page:px-1`;
  return (
    <div data-time-bar className="flex flex-wrap items-center gap-1 @max-[23rem]/page:gap-[3px] @max-[19rem]/page:gap-[2px]">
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
      {/* A phone narrower than 23rem has no room for a track (the bar's other controls take it all at 44 px), so it keeps the rate chips and LIVE, which replay and return. The title sits on a wrapper as well: a disabled input shows no tooltip of its own. In the docked panel the track has a row of its own, the panel's whole width, under LIVE, the speeds, the clock and Share. */}
      <span
        title={idle ? IDLE : `Since ${replay!.since}`}
        className={`mx-1 w-0 min-w-[40px] flex-1 @max-[23rem]/page:hidden in-data-[sheet=docked]:order-last in-data-[sheet=docked]:mx-0 in-data-[sheet=docked]:basis-full ${liveOnly ? "hidden" : "flex"}`}
      >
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
          className="h-11 w-full min-w-0 cursor-pointer accent-ink disabled:cursor-not-allowed disabled:accent-muted disabled:opacity-50"
        />
      </span>
      <div aria-hidden className={`h-6 w-px shrink-0 bg-hairline @max-[26rem]/page:hidden ${liveOnly ? "ml-1" : "in-data-[sheet=docked]:hidden"}`} />
      {/* On a phone the zone sits under the time, so naming it costs the scrubber none of its width; under 22rem it is only read out. */}
      <time title={title || undefined} className={`flex shrink-0 flex-col in-data-[sheet=docked]:ml-auto items-center px-3 text-sm font-semibold leading-tight tabular-nums @max-[26rem]/page:px-2 ${NARROW_TYPE} @max-[23rem]/page:px-[5px] @max-[19rem]/page:px-[2px]`}>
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

const THEME_OPTIONS: { key: ThemeKey; label: string }[] = [
  { key: "light", label: "Light" },
  { key: "dark", label: "Dark" },
  { key: "satellite", label: "Satellite" },
];

/** A heading in the menu. */
export const MENU_HEADING = "text-[13px] font-semibold text-muted";
/** One of a few to choose from, in the menu. */
export const menuOption = (on: boolean) => `flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-full px-2 text-center text-[15px] font-semibold ${on ? "bg-accent text-on-accent" : "bg-well text-ink-2"}`;
/** They stand as many to a row as fit. */
const MENU_GRID = "grid grid-cols-[repeat(auto-fit,minmax(min(4.5rem,100%),1fr))] gap-1.5";

const GRAPHICS_LABELS: Record<GraphicsChoice, string> = { auto: "Auto", low: "Low", medium: "Medium", high: "High" };

export interface GraphicsProps {
  quality: GraphicsState;
  onQuality: (choice: GraphicsChoice) => void;
}

/** What to spend on drawing: Auto, with the tier it has come to, or a tier picked by hand. */
export function GraphicsChoices({ quality, onQuality }: GraphicsProps) {
  const now = GRAPHICS_LABELS[quality.tier];
  return (
    <div role="group" aria-label="Graphics" className="flex flex-col gap-1.5">
      <p aria-hidden className={MENU_HEADING}>
        Graphics{quality.choice === "auto" ? ` (now ${now})` : ""}
      </p>
      <div className={MENU_GRID}>
        {GRAPHICS_CHOICES.map((choice) => (
          <button key={choice} type="button" aria-pressed={choice === quality.choice} aria-label={choice === "auto" && choice === quality.choice ? `Auto, now ${now}` : undefined} onClick={() => onQuality(choice)} className={menuOption(choice === quality.choice)}>
            {GRAPHICS_LABELS[choice]}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The map's style: the same model in another light. */
export function MapStyles({ theme, onChange }: { theme: ThemeKey; onChange: (theme: ThemeKey) => void }) {
  return (
    <div role="group" aria-label="Map style" className="flex flex-col gap-1.5">
      <p aria-hidden className={MENU_HEADING}>
        Map style
      </p>
      <div className={MENU_GRID}>
        {THEME_OPTIONS.map(({ key, label }) => (
          <button key={key} type="button" aria-pressed={key === theme} onClick={() => onChange(key)} className={menuOption(key === theme)}>
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
