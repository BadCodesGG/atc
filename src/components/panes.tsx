import type { TrafficCounts } from "@/lib/aircraft-state";
import type { Airport } from "@/lib/airports";
import { readoutNote, type TrafficReadout } from "@/lib/feed-health";
import { figure, inViewTitle } from "@/lib/airports-in-view";
import type { Filters, FilterOptions } from "@/lib/filters";
import { describeWeather, describeWind, formatVisibility, type Metar } from "@/lib/metar";
import type { ThemeKey } from "@/lib/scene/theme";
import { TURN_STEP, ZOOM_STEP } from "@/lib/scene/view-keys";
import { AlertsMenu } from "./alerts-menu";
import { type CameraProps, CameraSwitch } from "./cards";
import { ColumnPanel, type ColumnProps, type GraphicsProps, GraphicsChoices, Legend, MapStyles, MENU_HEADING, menuOption } from "./chrome";
import { FilterControl, type FilterReadout } from "./filter-control";
import { HomeCopy } from "./home-copy";
import { MAIN, PANE, SheetBody, SheetHead, useInSheet } from "./sheet";
import { RING } from "./shadows";
import type { AlertsControl } from "./use-alerts";
import type { RadarControl } from "./use-radar";

/** What the Sheet shows with no flight picked: the airport, the World map, and the menu over either. */

interface TrafficProps extends ColumnProps {
  airport: Airport;
  counts: TrafficCounts | null;
  /** Said when there is no traffic to count. */
  note: string | null;
  readout: TrafficReadout;
  metar: Metar | null;
}

// Until the feed has answered, or with nothing to read it from, there are no figures: a zero would say the airfield is empty.
const countedOf = ({ readout, note, counts }: TrafficProps) => (readout === "ready" && !note ? counts : null);

/** The airport's movements, Pulse and Board, its counts and its wind: in its own pane, and under the card of a flight followed there. */
export function AirportTraffic(props: TrafficProps) {
  const { airport, note, readout, metar } = props;
  const counted = countedOf(props);
  return (
    <>
      <ColumnPanel {...props} />
      <div className="flex flex-col gap-1 text-sm text-muted">
        <p>{airport.name}</p>
        <p aria-live="polite" aria-busy={readout === "loading"} className="counts tabular-nums">
          {note ?? (counted ? `${counted.tracked} tracked, ${counted.onGround} on the ground, ${counted.moving} moving` : (readoutNote(readout) ?? ""))}
        </p>
        {metar?.wind && (
          <p data-weather title={metar.raw}>
            {[`Wind ${describeWind(metar.wind)}`, metar.visibilityM !== null && metar.visibilityM < 15_000 ? formatVisibility(metar.visibilityM) : null, describeWeather(metar)].filter(Boolean).join(", ")}
          </p>
        )}
      </div>
    </>
  );
}

/** The airport: its counts and wind in the title row, its traffic under it. */
export function AirportPane({ traffic, total, cameras }: { traffic: TrafficProps; /** How many aircraft there are in all, with the filters on. */ total: number | null; cameras: CameraProps }) {
  const { docked, height, settle } = useInSheet();
  const { airport, note, readout, metar } = traffic;
  const counted = countedOf(traffic);
  const wind = metar?.wind ? `wind ${describeWind(metar.wind, { short: true })}` : "";
  const tracked = counted ? `${counted.tracked}${total !== null && total !== counted.tracked ? ` of ${total}` : ""} tracked` : (readoutNote(readout, { short: true }) ?? (note ? "No live traffic" : ""));
  return (
    <section aria-label="Airport" className={PANE}>
      <SheetHead title={`${airport.code.toUpperCase()} Live`} sub={[tracked, wind].filter(Boolean).join(", ")}>
        {!docked && height === "tucked" && (
          <button type="button" onClick={() => settle("half")} className={MAIN}>
            Movements
          </button>
        )}
      </SheetHead>
      {/* The page's About and FAQ follow the airport's traffic, in the server's HTML too (home-copy.tsx). */}
      <SheetBody after={<HomeCopy />}>
        <AirportTraffic {...traffic} />
        <CameraSwitch {...cameras} />
      </SheetBody>
    </section>
  );
}

/** An airport in the World map's view, and how many aircraft are there (null: not counted yet). */
export interface AirportRow {
  code: Airport["code"];
  name: string;
  city: string;
  aircraft: number | null;
}

/** The World map with nothing picked: the airports in view, the busiest first. A press flies there. */
export function MapPane({ inView, airports, onAirport }: { inView: { shown: number; total: number } | null; airports: readonly AirportRow[]; onAirport: (code: Airport["code"]) => void }) {
  const { docked, height, settle } = useInSheet();
  const { title, sub } = inViewTitle(airports.length, inView?.shown ?? 0, inView?.total);
  return (
    <section aria-label="World map" className={PANE}>
      <SheetHead title={title} sub={inView ? sub : "Zoom in to see aircraft"}>
        {!docked && height === "tucked" && (
          <button type="button" onClick={() => settle("half")} className={MAIN}>
            Airports
          </button>
        )}
      </SheetHead>
      <SheetBody>
        {airports.length ? (
          <ul data-airports aria-label="Airports in view" className="flex flex-col gap-1.5">
            {airports.map((a) => (
              <li key={a.code}>
                <button type="button" data-row={a.code} onClick={() => onAirport(a.code)} className={`flex min-h-[56px] w-full items-center gap-3 rounded-md px-3 py-1.5 text-left ${RING}`}>
                  <span className="w-11 shrink-0 text-base font-bold tabular-nums">{a.code.toUpperCase()}</span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-[15px] font-semibold">{a.city}</span>
                    <span className="text-sm leading-[18px] text-muted">{a.name}</span>
                  </span>
                  <span className="shrink-0 text-sm text-ink-2 tabular-nums">{a.aircraft === null ? "Not counted" : `${figure(a.aircraft)} aircraft`}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No airport with a 3D model is in view. Move the map or zoom out to find one.</p>
        )}
      </SheetBody>
    </section>
  );
}

interface MenuPaneProps extends GraphicsProps {
  onMap: boolean;
  filters: Filters;
  options: FilterOptions;
  readout: FilterReadout | null;
  onFilters: (filters: Filters) => void;
  alerts: AlertsControl;
  radar: RadarControl;
  theme: ThemeKey;
  onTheme: (theme: ThemeKey) => void;
  /** Whether there is a framed view to go back to: the reader has moved off it, or is on the map. */
  moved: boolean;
  onZoom: (factor: number) => void;
  onTurn: (deg: number) => void;
  onReset: () => void;
}

/** The menu: the filters and every setting of the page. The view's own steps are here for a reader who does not drag; docked, zoom is on the map. */
export function MenuPane({ onMap, filters, options, readout, onFilters, alerts, radar, theme, onTheme, quality, onQuality, moved, onZoom, onTurn, onReset }: MenuPaneProps) {
  const { docked, closeOver } = useInSheet();
  return (
    <section aria-label="Menu" className={PANE}>
      <SheetHead title="Menu" sub="Filters and settings" onClose={closeOver} />
      <SheetBody>
        <FilterControl filters={filters} options={options} readout={readout} onChange={onFilters} />
        <AlertsMenu alerts={alerts} />
        {onMap && (
          <div data-radar role="group" aria-label="Layers" className="flex flex-col gap-1.5">
            {/* The switch is the reader's choice, the service down or not: the app retries on its own and the notice strip alone says it is unavailable; a press turns the layer off (owner, 2026-12-02). */}
            <button type="button" aria-pressed={radar.on} onClick={radar.toggle} className={`flex min-h-[52px] items-center justify-between gap-3 rounded-md px-3.5 text-left ${radar.on ? "bg-accent text-on-accent" : "bg-well text-ink"}`}>
              <span className="flex min-w-0 flex-col">
                <span className="text-base font-bold">Radar</span>
                <span className="text-sm opacity-80">{radar.status === "loading" ? "Loading radar" : radar.age ? `Rain and storms, ${radar.age}` : "Rain and storms on the map"}</span>
              </span>
              <span aria-hidden className="text-sm font-semibold">
                {radar.on ? "On" : "Off"}
              </span>
            </button>
          </div>
        )}
        <MapStyles theme={theme} onChange={onTheme} />
        <GraphicsChoices quality={quality} onQuality={onQuality} />
        <div role="group" aria-label="View" className="flex flex-col gap-1.5">
          <p aria-hidden className={MENU_HEADING}>
            View
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            {!docked && (
              <>
                <button type="button" onClick={() => onZoom(ZOOM_STEP)} className={menuOption(false)}>
                  Zoom in
                </button>
                <button type="button" onClick={() => onZoom(1 / ZOOM_STEP)} className={menuOption(false)}>
                  Zoom out
                </button>
              </>
            )}
            <button type="button" title="Turn left (right-drag, Q)" onClick={() => onTurn(-TURN_STEP)} className={menuOption(false)}>
              Turn left
            </button>
            <button type="button" title="Turn right (right-drag, E)" onClick={() => onTurn(TURN_STEP)} className={menuOption(false)}>
              Turn right
            </button>
            {moved && (
              <button type="button" onClick={onReset} className={menuOption(false)}>
                Reset view
              </button>
            )}
          </div>
        </div>
        {!onMap && (
          <div className="flex flex-col gap-1.5">
            <p aria-hidden className={MENU_HEADING}>
              Color key
            </p>
            <Legend />
          </div>
        )}
      </SheetBody>
    </section>
  );
}
