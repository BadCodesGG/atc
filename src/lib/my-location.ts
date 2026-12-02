/**
 * My location and Overhead: the pure part. Great-circle distance and bearing from the viewer's position, the compass
 * point a bearing reads as, the radius filter and the nearest-first sort, and the guard that keeps the position out
 * of anything written (the address, the map hash, a share link). The position lives in memory only.
 */
import { EARTH_RADIUS_M } from "./geo";
import { type MapHash, withMapHash } from "./share-link";

const RAD = Math.PI / 180;
/** Metres in a statute mile, and in a kilometre. */
export const MILE_M = 1609.344;
export const KM_M = 1000;

/** The radii the Sheet offers, miles; 10 is the default. */
export const RADII_MI = [5, 10, 25, 50] as const;
export type RadiusMi = (typeof RADII_MI)[number];
export const DEFAULT_RADIUS_MI: RadiusMi = 10;

/** Over this accuracy, metres, the fix is rough and the Sheet says so. */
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
  return ((Math.atan2(y, x) / RAD) % 360 + 360) % 360;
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

/** The items within the radius of the position, nearest first; ties keep their order. */
export function overhead<T extends Position>(here: Position, items: readonly T[], radiusMi: number): Overhead<T>[] {
  const limit = radiusMi * MILE_M;
  const out: Overhead<T>[] = [];
  for (const item of items) {
    if (!Number.isFinite(item.latitude) || !Number.isFinite(item.longitude)) continue;
    const d = distanceM(here, item);
    if (d > limit) continue;
    const b = bearingDeg(here, item);
    out.push({ item, distanceM: d, bearingDeg: b, point: compassPoint(b) });
  }
  return out.sort((a, b) => a.distanceM - b.distanceM);
}

export type DistanceUnit = "mi" | "km";

/** A distance as the app's unit setting shows it: one decimal under 10, whole above. */
export function formatDistance(metres: number, unit: DistanceUnit): string {
  const v = metres / (unit === "mi" ? MILE_M : KM_M);
  return `${v < 10 ? v.toFixed(1) : Math.round(v).toString()} ${unit}`;
}

/** A radius in the app's unit: miles as offered, or the kilometres they are. */
export function formatRadius(radiusMi: number, unit: DistanceUnit): string {
  return unit === "mi" ? `${radiusMi} mi` : `${Math.round((radiusMi * MILE_M) / KM_M)} km`;
}

/** Whether a fix is rough: its accuracy, metres, is over a kilometre. */
export const isRoughFix = (accuracyM: number) => accuracyM > ROUGH_FIX_M;

/** The keys a position could be written under in an address or a share link; none may be written. */
const POSITION_KEYS = ["lat", "lon", "lng", "latitude", "longitude", "me", "here", "loc", "location", "pos", "position", "geo"];

/**
 * An address or share link with the position stripped: no position key in its query or hash, and no digits of the
 * position's own coordinates (to 3 decimals, about 100 m) anywhere in it. Every write of the address and every share
 * link goes through this.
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
    const hash = new URLSearchParams(u.hash.slice(1));
    let changed = false;
    for (const k of POSITION_KEYS) {
      if (hash.has(k)) {
        hash.delete(k);
        changed = true;
      }
    }
    if (changed) u.hash = hash.toString();
  }
  let out = u.toString();
  if (here && holdsPosition(out, here)) {
    // A coordinate pair of the position under any other name: drop the query and hash rather than leak it.
    u.search = "";
    u.hash = "";
    out = u.toString();
  }
  return out;
}

/** Whether a string holds the position's coordinates (either one, to 3 decimals). */
export function holdsPosition(text: string, here: Position): boolean {
  const lat = here.latitude.toFixed(3);
  const lon = here.longitude.toFixed(3);
  return text.includes(lat) || text.includes(lon);
}

/** How near the viewer's position a map view is private: past the widest radius, with room to spare. */
export const PRIVATE_VIEW_M = 100_000;

/** Whether a view centred here would give the viewer's position away (so it is not written to the address or a share link). */
export function privateView(center: Position, here: Position | null): boolean {
  return !!here && distanceM(center, here) < PRIVATE_VIEW_M;
}

/** The map camera a share link may carry: none for a view near the viewer's position. */
export function shareableMap(cam: MapHash, here: Position | null): MapHash | null {
  return privateView({ latitude: cam.lat, longitude: cam.lng }, here) ? null : cam;
}

/** The address hash the map writes for its camera: unchanged (the last view written stays) for a view near the viewer's position. */
export function mapHashToWrite(hash: string, cam: MapHash, here: Position | null): string {
  return shareableMap(cam, here) ? withMapHash(hash, cam) : hash;
}
