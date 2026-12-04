import { type Airport, airportByCode } from "./airports";
import { onLeg, type Origin, toLocal } from "./geo";
import { type SkyPoint, skyPhase } from "./globe/map-traffic";
import type { FlightRoute, RouteEnd } from "./routes";

/**
 * Whether a flight's route agrees with what its aircraft is doing: the World map's card, a Diorama's flight card and a
 * Journey show a route only where it does. adsbdb files a route under the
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
export function names(end: RouteEnd, airport: Airport): boolean {
  const code = end.code.toLowerCase();
  const icao = end.code.toUpperCase();
  return code === airport.code || icao === airport.icao || (!!airport.formerly && (code === airport.formerly.code || icao === airport.formerly.icao));
}

/** Where a route's end is: as the route places it, else the built airport it names; null when neither. */
function placeOf(end: RouteEnd): Origin | null {
  if (end.latitude !== undefined && end.longitude !== undefined) return { latitude: end.latitude, longitude: end.longitude };
  return airportByCode(end.code.toLowerCase()) ?? null;
}

/**
 * Whether `route` fits the aircraft `a`: one arriving at or departing from a built airport (classify's judgement,
 * as the map colours it) must be arriving at the route's destination or departing from its origin; and one
 * whose route's ends are placed must be on the leg between them, near its great circle and not far past an end.
 * An aircraft on the ground is not judged (the page tells a departure from an arrival there by its route).
 */
export function routeFits(route: FlightRoute, a: SkyPoint, airports: readonly Airport[]): boolean {
  if (a.onGround) return true;
  // Only a phase its vertical rate settles calls a route wrong: level in the circuit, heading away, may be downwind.
  const phase = skyPhase(a, airports);
  const settled = phase.judgedBy === "rate";
  if (settled && phase.kind === "arriving" && phase.airport && !names(route.destination, phase.airport)) return false;
  if (settled && phase.kind === "departing" && phase.airport && !names(route.origin, phase.airport)) return false;
  return onRouteLeg(route, a);
}

/**
 * Whether a point is on `route`'s leg, from where it is alone: near the leg's great circle and not far past an end.
 * True when an end is not placed (nothing to judge by). For a flight known only by where it is (a lookup carries no
 * heading or climb), this is all of routeFits that can judge it.
 */
export function onRouteLeg(route: FlightRoute, a: Origin): boolean {
  const from = placeOf(route.origin);
  const to = placeOf(route.destination);
  if (!from || !to) return true;
  const { offM, alongM, lengthM } = onLeg(from, to, a);
  if (offM > Math.max(OFF_LEG_M, lengthM * OFF_LEG_SHARE)) return false;
  return alongM > -PAST_END_M && alongM < lengthM + PAST_END_M;
}

/** The route, where it fits the aircraft `a` (routeFits); null when it does not, or with no route. */
export function fittingRoute(route: FlightRoute | null, a: SkyPoint, airports: readonly Airport[]): FlightRoute | null {
  return route && routeFits(route, a, airports) ? route : null;
}

/** Within this of the airport it set out from, metres, the page lands on that airport's Diorama to follow a flight picked on the map. */
const LAND_NEAR_M = 150_000;

/**
 * Where a flight followed from the World map set out (atc-app.tsx followMapFlight): the route's origin where that is
 * a built airport; else the built airport nearest the aircraft stands in for it (the Journey needs one for its
 * procedures and its first shot), never the route's destination (a flight from Mexico City followed
 * near Atlanta was given Atlanta, its destination, as its origin). The page lands on the origin's Diorama
 * (`landHere`) while the flight is near it and it is where the flight set out: the route's, or the airport a flight
 * with no route is departing from, never a stand-in it is arriving at or passing.
 */
export function mapFollowOrigin(route: FlightRoute | null, a: SkyPoint, airports: readonly Airport[]): { origin: Airport; originKnown: boolean; landHere: boolean } {
  const distance = (x: Airport) => Math.hypot(...toLocal(x, a.latitude, a.longitude));
  const named = route ? airports.find((x) => names(route.origin, x)) : undefined;
  if (named) return { origin: named, originKnown: true, landHere: distance(named) < LAND_NEAR_M };
  const candidates = route ? airports.filter((x) => !names(route.destination, x)) : airports;
  const nearest = (candidates.length ? candidates : airports).reduce((best, x) => (distance(x) < distance(best) ? x : best));
  const phase = skyPhase(a, airports);
  const departing = !route && phase.kind === "departing" && phase.airport?.code === nearest.code;
  return { origin: nearest, originKnown: false, landHere: departing && distance(nearest) < LAND_NEAR_M };
}
