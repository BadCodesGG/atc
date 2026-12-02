import { type Bounds, inBounds } from "./alerts";
import type { AirportCount } from "./region";

interface Place {
  code: string;
  latitude: number;
  longitude: number;
}

/** The airports in the World map's view with their aircraft, the busiest first; those not counted (null) last, equals by code. */
export function airportsInView<A extends Place>(
  airports: readonly A[],
  counts: Partial<Record<string, AirportCount>>,
  view: Bounds,
): { airport: A; aircraft: number | null }[] {
  return airports
    .filter((a) => inBounds(view, a.latitude, a.longitude))
    .map((airport) => ({ airport, aircraft: counts[airport.code]?.total ?? null }))
    .sort((a, b) => (b.aircraft ?? -1) - (a.aircraft ?? -1) || a.airport.code.localeCompare(b.airport.code));
}

export const figure = (x: number) => x.toLocaleString("en-US");

/** The Sheet's title row on the World map with nothing picked: what the filters leave of the aircraft, where they hide some. */
export function inViewTitle(airports: number, aircraft: number, total = aircraft): { title: string; sub: string } {
  return { title: `${airports || "No"} airport${airports === 1 ? "" : "s"}`, sub: `${figure(aircraft)}${total === aircraft ? "" : ` of ${figure(total)}`} aircraft in view` };
}
