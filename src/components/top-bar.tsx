import type { ReactNode } from "react";
import { type Airport, AIRPORTS } from "@/lib/airports";
import { RADAR_CREDIT } from "@/lib/radar";
import { ZOOM_STEP } from "@/lib/scene/view-keys";
import { AirportPicker } from "./airport-picker";
import { DataCredit } from "./chrome";
import { RAISED } from "./shadows";
import type { RadarControl } from "./use-radar";
import type { SheetControl } from "./use-sheet";

interface TopBarProps {
  airport: Airport;
  onAirport: (code: Airport["code"]) => void;
  /** Whether the picker takes focus as it appears: after a pick, the page below is rebuilt and the focus would be lost. */
  focusPicker: boolean;
  /** On the World map the bar names the map, not the airport the picker is on. */
  onMap: boolean;
  sheet: SheetControl;
  filtersOn: boolean;
  alertsOn: boolean;
  /** What stands under the bar: the notice. */
  children?: ReactNode;
}

/** The airport, search and the menu, over the map on every screen. A dot on the menu says filters or alerts are on. */
export function TopBar({ airport, onAirport, focusPicker, onMap, sheet, filtersOn, alertsOn, children }: TopBarProps) {
  const on = [filtersOn && "filters on", alertsOn && "alerts on"].filter(Boolean).join(", ");
  return (
    <div data-top-chrome data-panel-hidden={sheet.hidden || undefined} className="top-chrome">
      {/* Read out, and found by the e2e specs by its class (e2e/chrome/sheet.spec.ts). */}
      <h1 className="atc-title sr-only">{onMap ? `Live map, ${AIRPORTS.length} airports` : `${airport.code.toUpperCase()} Live, ${airport.name}`}</h1>
      <div data-top-bar className={`flex items-center gap-[4px] rounded-lg bg-surface p-[4px] ${RAISED}`}>
        <AirportPicker airport={airport} onPick={onAirport} focusOnMount={focusPicker} onMap={onMap} />
        <button
          type="button"
          data-open-search
          aria-label="Search flights, airports and gates"
          aria-expanded={sheet.over === "search"}
          title="Search (/)"
          onClick={() => sheet.open("search")}
          className="flex h-[44px] min-w-[44px] flex-1 items-center gap-2 overflow-hidden rounded-full px-[12px] text-left text-base text-muted"
        >
          <svg aria-hidden viewBox="0 0 16 16" className="size-[18px] shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
            <path d="M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10ZM10.8 10.8 14 14" />
          </svg>
          <span className="search-words truncate">Search flights</span>
        </button>
        <button
          type="button"
          data-open-menu
          aria-label={on ? `Menu, ${on}` : "Menu"}
          aria-expanded={sheet.over === "menu"}
          onClick={() => (sheet.over === "menu" ? sheet.closeOver() : sheet.open("menu"))}
          className="relative flex size-[44px] shrink-0 items-center justify-center rounded-full text-ink"
        >
          <svg aria-hidden viewBox="0 0 20 20" className="size-[20px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M3 5h14M3 10h14M3 15h14" />
          </svg>
          {on && <span aria-hidden data-menu-dot className="absolute right-[7px] top-[8px] size-[10px] rounded-full bg-taxiing shadow-[0_0_0_2px_var(--color-surface)]" />}
        </button>
      </div>
      {children}
    </div>
  );
}

/** Beside the docked panel: zoom, with the place under it kept for My location. */
export function MapButtons({ sheet, onZoom }: { sheet: SheetControl; onZoom: (factor: number) => void }) {
  if (!sheet.docked) return null;
  const button = (name: string, hint: string, factor: number, d: string) => (
    <button type="button" aria-label={name} title={hint} onClick={() => onZoom(factor)} className={`flex size-[44px] items-center justify-center rounded-full bg-surface text-ink-2 ${RAISED}`}>
      <svg aria-hidden viewBox="0 0 16 16" className="size-4">
        <path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    </button>
  );
  return (
    <div role="group" aria-label="Zoom" data-map-foot data-panel-hidden={sheet.hidden || undefined} className="map-buttons">
      {button("Zoom in", "Zoom in (scroll, +)", ZOOM_STEP, "M8 3v10M3 8h10")}
      {button("Zoom out", "Zoom out (scroll, -)", 1 / ZOOM_STEP, "M3 8h10")}
    </div>
  );
}

/** What brings the hidden panel back. */
export function ShowPanel({ sheet }: { sheet: SheetControl }) {
  if (!sheet.hidden) return null;
  return (
    <button type="button" data-sheet-show onClick={() => sheet.setHidden(false)} className={`show-panel min-h-[52px] rounded-full bg-surface px-5 text-base font-semibold text-ink ${RAISED}`}>
      Show panel
    </button>
  );
}

/** The lines the data's terms ask for, on the map above the Sheet: the feeds' and, while the radar is on it, RainViewer's with the age of the frame drawn. */
export function Credits({ radar, onMap }: { radar: RadarControl; onMap: boolean }) {
  return (
    <div className="credits">
      {/* Credited while it loads or draws; down, the notice strip says so and there is nothing to credit. */}
      {onMap && (radar.status === "loading" || radar.status === "ready") && (
        <p data-radar-credit className="whitespace-nowrap rounded-xs bg-surface px-1.5 text-[10px] leading-3 text-label">
          {radar.age ? `Radar · ${radar.age} · ` : "Loading radar · "}
          <a href={RADAR_CREDIT.href} target="_blank" rel="noopener" className="relative underline underline-offset-2 after:absolute after:-inset-x-1 after:-inset-y-1.5 after:content-['']">
            {RADAR_CREDIT.text}
          </a>
        </p>
      )}
      <DataCredit />
    </div>
  );
}
