/**
 * Local flat-earth frame around an airport: x metres east, y metres north of the reference point.
 * An azimuthal equidistant projection on the WGS84 mean radius: under a millimetre of error per
 * kilometre out to the 30 km the scene uses, and exactly invertible.
 */

/** The Earth's mean radius, metres: the sphere these conversions run on, and MapLibre's own `earthRadius`. */
export const EARTH_RADIUS_M = 6_371_008.8;
const R = EARTH_RADIUS_M;
const RAD = Math.PI / 180;

export interface Origin {
  latitude: number;
  longitude: number;
}

export function toLocal(origin: Origin, latitude: number, longitude: number): [number, number] {
  const p0 = origin.latitude * RAD;
  const p = latitude * RAD;
  const dl = (longitude - origin.longitude) * RAD;
  const cosc = Math.sin(p0) * Math.sin(p) + Math.cos(p0) * Math.cos(p) * Math.cos(dl);
  const c = Math.acos(Math.min(1, Math.max(-1, cosc)));
  const k = c < 1e-12 ? 1 : c / Math.sin(c);
  return [R * k * Math.cos(p) * Math.sin(dl), R * k * (Math.cos(p0) * Math.sin(p) - Math.sin(p0) * Math.cos(p) * Math.cos(dl))];
}

export function toGeo(origin: Origin, x: number, y: number): [number, number] {
  const rho = Math.hypot(x, y);
  if (rho < 1e-9) return [origin.latitude, origin.longitude];
  const c = rho / R;
  const p0 = origin.latitude * RAD;
  const lat = Math.asin(Math.cos(c) * Math.sin(p0) + (y * Math.sin(c) * Math.cos(p0)) / rho);
  const lon = origin.longitude * RAD + Math.atan2(x * Math.sin(c), rho * Math.cos(p0) * Math.cos(c) - y * Math.sin(p0) * Math.sin(c));
  return [lat / RAD, lon / RAD];
}

/** Metres in a foot, and metres a second in a knot. */
export const FEET = 0.3048;
export const KNOTS = 1852 / 3600;

/** A heading or bearing, degrees, brought into [0, 360). */
export const wrap360 = (degrees: number) => ((degrees % 360) + 360) % 360;
/** The signed turn from one heading to another, the short way round, degrees in [-180, 180). */
export const turn = (from: number, to: number) => ((((to - from) % 360) + 540) % 360) - 180;

/** The initial great-circle bearing from a to b, radians (not degrees, unlike the headings above), clockwise from north. */
export function bearingRad(a: Origin, b: Origin): number {
  const [p1, p2, dl] = [a.latitude * RAD, b.latitude * RAD, (b.longitude - a.longitude) * RAD];
  return Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl));
}

/** The great-circle distance from a to b, radians of arc (times EARTH_RADIUS_M for metres). */
export function arcRad(a: Origin, b: Origin): number {
  const h = Math.sin(((b.latitude - a.latitude) * RAD) / 2) ** 2 + Math.cos(a.latitude * RAD) * Math.cos(b.latitude * RAD) * Math.sin(((b.longitude - a.longitude) * RAD) / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** How far `p` is off the great circle from `from` to `to`, how far along it (negative short of `from`), and the leg's length, metres. */
export function onLeg(from: Origin, to: Origin, p: Origin): { offM: number; alongM: number; lengthM: number } {
  const d = arcRad(from, p);
  const off = Math.asin(Math.sin(d) * Math.sin(bearingRad(from, p) - bearingRad(from, to)));
  const along = Math.acos(Math.max(-1, Math.min(1, Math.cos(d) / Math.cos(off))));
  const ahead = Math.cos(bearingRad(from, p) - bearingRad(from, to)) >= 0;
  return { offM: Math.abs(off) * R, alongM: (ahead ? along : -along) * R, lengthM: arcRad(from, to) * R };
}
