import { type Airport, airportByCode } from "./airports";
import { EARTH_RADIUS_M, type Origin, toLocal } from "./geo";
import { type SkyPoint, skyPhase } from "./globe/map-traffic";
import type { FlightRoute, RouteEnd } from "./routes";

/**
 * Whether a flight's route agrees with what its aircraft is doing (plan item 12). adsbdb files a route under the
 * callsign, and a callsign flies several legs a day: an aircraft descending into Atlanta was shown its next leg,
 * Memphis to Los Angeles, and one at 3,800 ft over Atlanta Jacksonville to Minneapolis. A route that does not fit
 * the aircraft is no route: the page says the route is unknown rather than show a wrong one.
 */

/** Off a leg's great circle by more than this, metres, or this share of the leg's length if more, an aircraft is not on it. */
const OFF_LEG_M = 150_000;
const OFF_LEG_SHARE = 0.25;
/** Past either end of the leg, along it, by more than this, metres, an aircraft is not on it. */
const PAST_END_M = 150_000;

/** Whether `end` names `airport`: by its code, its ICAO code, or the codes it had before a rename. */
function names(end: RouteEnd, airport: Airport): boolean {
  const code = end.code.toLowerCase();
  const icao = end.code.toUpperCase();
  return code === airport.code || icao === airport.icao || (!!airport.formerly && (code === airport.formerly.code || icao === airport.formerly.icao));
}

/** Where a route's end is: as the route places it, else the built airport it names; null when neither. */
function placeOf(end: RouteEnd): Origin | null {
  if (end.latitude !== undefined && end.longitude !== undefined) return { latitude: end.latitude, longitude: end.longitude };
  return airportByCode(end.code.toLowerCase()) ?? null;
}

const RAD = Math.PI / 180;

/** The initial bearing from a to b, radians. */
function bearing(a: Origin, b: Origin): number {
  const [p1, p2, dl] = [a.latitude * RAD, b.latitude * RAD, (b.longitude - a.longitude) * RAD];
  return Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl));
}

/** The great-circle distance from a to b, radians of arc. */
function arc(a: Origin, b: Origin): number {
  const h = Math.sin(((b.latitude - a.latitude) * RAD) / 2) ** 2 + Math.cos(a.latitude * RAD) * Math.cos(b.latitude * RAD) * Math.sin(((b.longitude - a.longitude) * RAD) / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** How far `p` is off the great circle from `from` to `to`, and how far along it, metres (negative short of `from`). */
function onLeg(from: Origin, to: Origin, p: Origin): { offM: number; alongM: number; lengthM: number } {
  const d = arc(from, p);
  const off = Math.asin(Math.sin(d) * Math.sin(bearing(from, p) - bearing(from, to)));
  const along = Math.acos(Math.max(-1, Math.min(1, Math.cos(d) / Math.cos(off))));
  const ahead = Math.cos(bearing(from, p) - bearing(from, to)) >= 0;
  return { offM: Math.abs(off) * EARTH_RADIUS_M, alongM: (ahead ? along : -along) * EARTH_RADIUS_M, lengthM: arc(from, to) * EARTH_RADIUS_M };
}

/**
 * Whether `route` fits the aircraft `a`: one arriving at or departing from a built airport (classify's judgement,
 * as the map colours it) must be arriving at the route's destination or departing from its origin; and one
 * whose route's ends are placed must be on the leg between them, near its great circle and not far past an end.
 * An aircraft on the ground is not judged (the page tells a departure from an arrival there by its route).
 */
export function routeFits(route: FlightRoute, a: SkyPoint, airports: readonly Airport[]): boolean {
  if (a.onGround) return true;
  const phase = skyPhase(a, airports);
  if (phase.kind === "arriving" && phase.airport && !names(route.destination, phase.airport)) return false;
  if (phase.kind === "departing" && phase.airport && !names(route.origin, phase.airport)) return false;
  const from = placeOf(route.origin);
  const to = placeOf(route.destination);
  if (!from || !to) return true;
  const { offM, alongM, lengthM } = onLeg(from, to, a);
  if (offM > Math.max(OFF_LEG_M, lengthM * OFF_LEG_SHARE)) return false;
  return alongM > -PAST_END_M && alongM < lengthM + PAST_END_M;
}

/** The route, where it fits the aircraft `a` (routeFits); null when it does not. With no aircraft to judge by, the route as given. */
export function fittingRoute(route: FlightRoute | null, a: SkyPoint | null, airports: readonly Airport[]): FlightRoute | null {
  return route && (!a || routeFits(route, a, airports)) ? route : null;
}

/**
 * Whether `route` fits an aircraft an airport's Diorama judges `state` (aircraft-state.ts assess): one in the air
 * arriving at `here` must be on a leg into it, one departing on a leg out of it; never a callsign's next leg out of
 * the airport it is landing at, nor the leg it flew in on as it climbs out (plan item 12). On the ground, or neither
 * arriving nor departing, the route is not judged.
 */
export function routeFitsHere(route: FlightRoute, a: { onGround: boolean; state: string }, here: Airport): boolean {
  if (a.onGround) return true;
  if (a.state === "arriving") return names(route.destination, here);
  if (a.state === "departing") return names(route.origin, here);
  return true;
}

/** Within this of the airport it set out from, metres, the page lands on that airport's Diorama to follow a flight picked on the map. */
const LAND_NEAR_M = 150_000;

/**
 * Where a flight followed from the World map set out (atc-app.tsx followMapFlight): the route's origin where that is
 * a built airport; else the built airport nearest the aircraft stands in for it (the Journey needs one for its
 * procedures and its first shot), never the route's destination (plan item 12: a flight from Mexico City followed
 * near Atlanta was given Atlanta, its destination, as its origin). The page lands on the origin's Diorama
 * (`landHere`) while the flight is near it and it is where the flight set out: the route's, or the airport a flight
 * with no route is departing from, never a stand-in it is arriving at or passing.
 */
export function mapFollowOrigin(route: FlightRoute | null, a: SkyPoint, airports: readonly Airport[]): { origin: Airport; originKnown: boolean; landHere: boolean } {
  const near = (x: Airport) => Math.hypot(...toLocal(x, a.latitude, a.longitude)) < LAND_NEAR_M;
  const named = route ? airports.find((x) => names(route.origin, x)) : undefined;
  if (named) return { origin: named, originKnown: true, landHere: near(named) };
  const candidates = route ? airports.filter((x) => !names(route.destination, x)) : airports;
  const distance = (x: Airport) => Math.hypot(...toLocal(x, a.latitude, a.longitude));
  const nearest = (candidates.length ? candidates : airports).reduce((best, x) => (distance(x) < distance(best) ? x : best));
  const phase = skyPhase(a, airports);
  const departing = !route && phase.kind === "departing" && phase.airport?.code === nearest.code;
  return { origin: nearest, originKnown: false, landHere: departing && near(nearest) };
}
