import { useId, useState } from "react";
import { ALTITUDE_BANDS, chosenCount, describeFilters, type Filters, type FilterOption, type FilterOptions, filtersActive, GROUND_STATES, type ListField, NO_FILTERS, SPEED_BANDS, toggleFilter } from "@/lib/filters";
import { RING } from "./shadows";

/**
 * The filters, in the menu: a row that opens the choices under it, grouped by what they narrow. The choices are the
 * page's (atc-app.tsx keeps them and writes them into the address). A chip is a toggle, so a screen reader hears each
 * one pressed or not.
 */

export interface FilterReadout {
  shown: number;
  total: number;
}

interface FilterControlProps {
  filters: Filters;
  /** The airlines, types, origins and destinations to offer: those in the traffic now, and any already chosen. */
  options: FilterOptions;
  /** What the filters leave showing out of everything there is; null while nothing is known yet. */
  readout: FilterReadout | null;
  onChange: (filters: Filters) => void;
}

const FUNNEL = (
  <svg aria-hidden viewBox="0 0 16 16" className="size-[18px]">
    <path d="M2.5 3.5h11L9.2 8.6v3.9l-2.4 1.2V8.6z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** Chips shown in a group before the rest are folded behind "Show all"; the ones chosen are always shown. */
const FOLD_AT = 8;

const chip = (on: boolean) => `flex min-h-[44px] min-w-[44px] items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold ${on ? "bg-accent text-on-accent" : `bg-surface text-ink-2 ${RING}`}`;

interface GroupProps {
  title: string;
  items: { key: string; name: string; count?: number }[];
  chosen: readonly string[];
  onToggle: (key: string) => void;
  /** Fold a long list behind "Show all". */
  fold?: boolean;
}

/** One group of chips under a heading. */
function ChipGroup({ title, items, chosen, onToggle, fold = false }: GroupProps) {
  const id = useId();
  const [all, setAll] = useState(false);
  if (items.length === 0) return null;
  const folded = fold && !all && items.length > FOLD_AT;
  const shown = folded ? items.filter((item, i) => i < FOLD_AT || chosen.includes(item.key)) : items;
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-2">
      <p id={id} className="text-xs font-semibold tracking-[0.04em] text-muted">
        {title}
      </p>
      <ul className="-m-1 flex flex-wrap gap-1.5 p-1">
        {shown.map((item) => {
          const on = chosen.includes(item.key);
          return (
            <li key={item.key}>
              <button type="button" aria-pressed={on} onClick={() => onToggle(item.key)} className={chip(on)}>
                {item.name}
                {item.count !== undefined && <span className={`tabular-nums ${on ? "opacity-80" : "text-muted"}`}>{item.count}</span>}
              </button>
            </li>
          );
        })}
        {fold && items.length > FOLD_AT && (
          <li>
            <button type="button" aria-expanded={all} onClick={() => setAll((a) => !a)} className="flex min-h-[44px] items-center rounded-full px-2.5 text-xs font-semibold text-muted">
              {all ? "Show fewer" : `Show all ${items.length}`}
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}

const named = (list: readonly { key: string; label: string }[]) => list.map((i) => ({ key: i.key, name: i.label }));
const counted = (options: FilterOption[]) => options.map((o) => ({ key: o.key, name: o.name, count: o.count }));

export function FilterControl({ filters, options, readout, onChange }: FilterControlProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const active = filtersActive(filters);
  const n = chosenCount(filters);
  const summary = describeFilters(filters);
  const toggle = (field: ListField) => (key: string) => onChange(toggleFilter(filters, field, key));

  const count = readout ? (active ? `${readout.shown.toLocaleString("en-US")} of ${readout.total.toLocaleString("en-US")} aircraft shown` : `${readout.total.toLocaleString("en-US")} aircraft`) : "No aircraft read yet";

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        aria-label={active ? `Filters, ${n} chosen` : "Filters"}
        title={active ? summary : undefined}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
        className={`flex min-h-[52px] items-center gap-3 rounded-[14px] px-3.5 text-left ${active ? "bg-accent text-on-accent" : "bg-well text-ink"}`}
      >
        {FUNNEL}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-base font-bold">Filters</span>
          <span data-filter-summary={active || undefined} className="truncate text-sm opacity-80">
            {active ? summary : count}
          </span>
        </span>
        <span className="text-sm font-semibold">{active ? n : "Off"}</span>
      </button>
      <section id={panelId} aria-label="Filters" hidden={!open} className="flex flex-col gap-3 pt-1 [&[hidden]]:hidden">
        <div className="flex min-h-[44px] items-center justify-between gap-3">
          <p aria-live="polite" className="text-sm text-muted tabular-nums">
            {count}
          </p>
          {active && (
            <button type="button" onClick={() => onChange(NO_FILTERS)} className={`flex min-h-[44px] shrink-0 items-center rounded-full px-3.5 text-sm font-semibold text-ink-2 ${RING}`}>
              Clear
            </button>
          )}
        </div>
        <div className="flex flex-col gap-3.5">
          <ChipGroup title="Airline" items={counted(options.airlines)} chosen={filters.airlines} onToggle={toggle("airlines")} fold />
          <ChipGroup title="Aircraft" items={counted(options.types)} chosen={filters.types} onToggle={toggle("types")} fold />
          <ChipGroup title="Ground state" items={named(GROUND_STATES)} chosen={filters.states} onToggle={toggle("states")} />
          <ChipGroup title="Altitude" items={named(ALTITUDE_BANDS)} chosen={filters.altitudes} onToggle={toggle("altitudes")} />
          <ChipGroup title="Speed" items={named(SPEED_BANDS)} chosen={filters.speeds} onToggle={toggle("speeds")} />
          <ChipGroup title="From" items={counted(options.origins)} chosen={filters.origins} onToggle={toggle("origins")} fold />
          <ChipGroup title="To" items={counted(options.destinations)} chosen={filters.destinations} onToggle={toggle("destinations")} fold />
          <ChipGroup title="Military" items={[{ key: "military", name: "Military only" }]} chosen={filters.military ? ["military"] : []} onToggle={() => onChange({ ...filters, military: !filters.military })} />
        </div>
      </section>
    </div>
  );
}
