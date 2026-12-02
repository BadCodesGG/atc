/**
 * My location and Overhead (CONTEXT.md): the pure part. Great-circle distance and bearing from the reader's position,
 * the compass point a bearing reads as, the airborne radius filter and nearest-first sort, the group an aircraft reads
 * as, the cells the circle needs, and the guard that keeps the position out of anything written (the address, a share
 * link). The position lives in memory only. Units are statute miles and feet, with no setting (one-sheet grill, 16).
 */
import { classify, knownType } from "./aircraft-class";
import type { Airport } from "./airports";
import { EARTH_RADIUS_M } from "./geo";

const RAD = Math.PI / 180;
/** Metres in a statute mile. */
export const MILE_M = 1609.344;

/** The radii Overhead offers, miles; 10 is the default. */
export const RADII_MI = [5, 10, 25, 50] as const;
export type RadiusMi = (typeof RADII_MI)[number];
export const DEFAULT_RADIUS_MI: RadiusMi = 10;

/** Over this accuracy, metres, the fix is rough and Overhead says so. */
export const ROUGH_FIX_M = 1000;

export interface Position {
  latitude: number;
  longitude: number;
}

/** Great-circle distance, metres (haversine on the app's Earth sphere). */
export function distanceM(from: Position, to: Position): number {
  const p1 = from.latitude * RAD;
  const p2 = to.latitude * RAD;
  const dp = p2 - p1;
  const dl = (to.longitude - from.longitude) * RAD;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Initial bearing from one point to another, degrees in [0, 360), 0 north, clockwise. */
export function bearingDeg(from: Position, to: Position): number {
  const p1 = from.latitude * RAD;
  const p2 = to.latitude * RAD;
  const dl = (to.longitude - from.longitude) * RAD;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (((Math.atan2(y, x) / RAD) % 360) + 360) % 360;
}

const POINTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;
export type CompassPoint = (typeof POINTS)[number];

/** The eight-point compass point a bearing reads as. */
export function compassPoint(bearing: number): CompassPoint {
  const b = ((bearing % 360) + 360) % 360;
  return POINTS[Math.round(b / 45) % 8];
}

export interface Overhead<T> {
  item: T;
  distanceM: number;
  bearingDeg: number;
  point: CompassPoint;
}

type Placed = Position & { onGround?: boolean };

/** Every airborne item with a position, with its distance and direction from here, nearest first; ties keep their order. */
function placed<T extends Placed>(here: Position, items: readonly T[]): Overhead<T>[] {
  const out: Overhead<T>[] = [];
  for (const item of items) {
    if (item.onGround || !Number.isFinite(item.latitude) || !Number.isFinite(item.longitude)) continue;
    const b = bearingDeg(here, item);
    out.push({ item, distanceM: distanceM(here, item), bearingDeg: b, point: compassPoint(b) });
  }
  return out.sort((a, b) => a.distanceM - b.distanceM);
}

/** Overhead: the airborne items within the radius of the position, nearest first. Aircraft on the ground are not Overhead. */
export function overhead<T extends Placed>(here: Position, items: readonly T[], radiusMi: number): Overhead<T>[] {
  const limit = radiusMi * MILE_M;
  return placed(here, items).filter((o) => o.distanceM <= limit);
}

/** The nearest airborne item known, at any distance (the empty state names it), or null with none. */
export function nearestKnown<T extends Placed>(here: Position, items: readonly T[]): Overhead<T> | null {
  return placed(here, items)[0] ?? null;
}

/** The next wider radius offered, or null at the widest. */
export function widerRadius(radiusMi: RadiusMi): RadiusMi | null {
  return RADII_MI.find((r) => r > radiusMi) ?? null;
}

/** A distance in statute miles: one decimal under 10, whole above. */
export function formatMiles(metres: number): string {
  const v = metres / MILE_M;
  return `${v < 10 ? v.toFixed(1) : Math.round(v).toString()} mi`;
}

/** A fix's accuracy as Overhead says it: whole miles, at least one. */
export const accuracyMiles = (accuracyM: number) => Math.max(1, Math.round(accuracyM / MILE_M));

/** Whether a fix is rough: its accuracy, metres, is over a kilometre. */
export const isRoughFix = (accuracyM: number) => accuracyM > ROUGH_FIX_M;

/** Whether a fix is so rough the circle may be wrong: its error is wider than the circle. */
export const widerThanCircle = (accuracyM: number, radiusMi: number) => accuracyM > radiusMi * MILE_M;

/** How old a fix is, as Overhead says it once the signal is lost. */
export function fixAge(ageMs: number): string {
  const min = Math.floor(ageMs / 60_000);
  return min < 1 ? "under a minute ago" : min === 1 ? "1 min ago" : `${min} min ago`;
}

export type Group = "Airliner" | "Private" | "Helicopter" | "Military" | "Aircraft";

/**
 * The group an aircraft reads as in Overhead (one-sheet grill, 20): military by its flag, then helicopters, private
 * light aircraft and business jets, and airliners, from its type and the category it broadcasts; with neither known,
 * "Aircraft", never a guess (an unknown type only draws as an airliner).
 */
export function groupOf(a: { typeCode: string | null; category: string | null; military: boolean; callsign: string | null }): Group {
  if (a.military) return "Military";
  const byType = knownType(a.typeCode);
  const category = a.category?.toUpperCase() ?? null;
  const byCategory = category && /^(A[1-7]|B[14])$/.test(category) ? classify(null, category) : null;
  const model = byType?.model ?? byCategory?.model ?? null;
  if (!model) return "Aircraft";
  if (model === "heli") return "Helicopter";
  if (model === "fighter" || model === "airlifter") return "Military";
  if (model === "light" || category === "A1") return "Private";
  // A tail-engined jet is a regional airliner under an airline's callsign, else a business jet.
  if (model === "rearjet") return a.callsign && /^[A-Z]{3}\d/.test(a.callsign) ? "Airliner" : "Private";
  return "Airliner";
}

/** The ground a circle of this radius around the position covers (for the feed's cells, which must cover it even when the view does not). */
export function circleBounds(here: Position, radiusMi: number): { west: number; south: number; east: number; north: number } {
  const dLat = (radiusMi * MILE_M) / EARTH_RADIUS_M / RAD;
  const dLon = dLat / Math.max(0.01, Math.cos(here.latitude * RAD));
  return { west: here.longitude - dLon, south: here.latitude - dLat, east: here.longitude + dLon, north: here.latitude + dLat };
}

/** The airport nearest the position within the radius, with its distance and direction, or null with none. */
export function nearestAirport(here: Position, airports: readonly Airport[], radiusMi: number): Overhead<Airport> | null {
  const near = placed(here, airports).filter((o) => o.distanceM <= radiusMi * MILE_M);
  return near[0] ?? null;
}

/** A flight low over the reader gives the area away even with no position in the link (one-sheet grill, 18). */
export const LOW_FT = 10_000;
export function hintsAtArea(o: { distanceM: number; item: { altitudeFt: number | null } }): boolean {
  return o.distanceM <= DEFAULT_RADIUS_MI * MILE_M && o.item.altitudeFt !== null && o.item.altitudeFt < LOW_FT;
}

/**
 * Whether a map view may be written to the address: never one centred within Overhead's widest circle of the last
 * position read, which would put the reader's area in the address and its history (even after the freeze lifts).
 */
export function writableView(center: Position, lastHere: Position | null): boolean {
  return !lastHere || distanceM(center, lastHere) > RADII_MI[RADII_MI.length - 1] * MILE_M;
}

/**
 * The map view a share link may carry: the same rule as the address (writableView), so no link made during or after
 * a fix holds a view centred within Overhead's widest circle of it. A view near it is dropped, not moved.
 */
export function shareableMap<T extends { lat: number; lng: number }>(map: T | null, lastHere: Position | null): T | null {
  return map && writableView({ latitude: map.lat, longitude: map.lng }, lastHere) ? map : null;
}

/**
 * What the share panel says once a position has been read (one-sheet grill, 18): never the position, but whether
 * the flight the link names, where it is now, is low over the reader, which gives the area away. Null before a fix.
 */
export function shareNoteFor(here: Position | null, flight: (Position & { altitudeFt: number | null; onGround?: boolean }) | null): string | null {
  if (!here) return null;
  const low = flight ? overhead(here, [flight], DEFAULT_RADIUS_MI).some(hintsAtArea) : false;
  return low ? "Your location is not in the link, but a flight low over you hints at your area." : "Your location is not in the link.";
}

/** The keys a position could be written under in an address or a share link; none may be written. */
const POSITION_KEYS = ["lat", "lon", "lng", "latitude", "longitude", "me", "here", "loc", "location", "pos", "position", "geo"];

/** How near a written number must be to a coordinate to count as it, degrees (about a kilometre). */
const NEAR_DEG = 0.01;

/** Whether a string holds the position: a number within about a kilometre of its latitude and one of its longitude, anywhere in it. */
export function holdsPosition(text: string, here: Position): boolean {
  let decoded = text;
  try {
    decoded = decodeURIComponent(text);
  } catch {}
  const numbers = (decoded.match(/-?\d+\.\d+/g) ?? []).map(Number);
  const near = (v: number) => numbers.some((n) => Math.abs(n - v) < NEAR_DEG);
  return near(here.latitude) && near(here.longitude);
}

/**
 * An address or share link with the position stripped: no position key in its query or hash, and, should the
 * position still be in it under any other name, no query or hash at all. Every share link goes through this.
 */
export function stripPosition(url: string, here: Position | null): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  for (const k of POSITION_KEYS) u.searchParams.delete(k);
  if (u.hash.length > 1) {
    const parts = u.hash.slice(1).split("&");
    const key = (p: string) => {
      try {
        return decodeURIComponent(p.split("=")[0]);
      } catch {
        return p.split("=")[0];
      }
    };
    const kept = parts.filter((p) => !POSITION_KEYS.includes(key(p)));
    if (kept.length !== parts.length) u.hash = kept.length ? `#${kept.join("&")}` : "";
  }
  if (here && holdsPosition(u.toString(), here)) {
    u.search = "";
    u.hash = "";
  }
  return u.toString();
}
