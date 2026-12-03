import type { Page, Route } from "@playwright/test";
import { CALLSIGN, flatTerrain, HEX } from "../../scripts/lib/en-route.mjs";

/**
 * Stub builders for the page's own API and its tiles. Each matches the bare canonical path (`/api/hex/a37fb0`,
 * never a pattern with a query: the app's routes redirect a query string away), so a stub answers exactly the
 * request the page makes. The en-route flight is scripts/lib/en-route.mjs's (JBU1897, a37fb0: in the
 * fixture's sky 51 NM west of Atlanta), so the specs and the smokes follow the same aircraft.
 */

export { CALLSIGN, HEX };

/** Answers `path` (a bare pathname, "/api/flight/JBU1897") with `handler`; other requests go on. */
export async function stubApi(page: Page, path: string, handler: (route: Route) => Promise<void> | void): Promise<void> {
  await page.route((url) => url.pathname === path, handler);
}

/** An aircraft as the page's /api/hex answer carries it. */
export interface StubAircraft {
  hex: string;
  callsign: string;
  typeCode?: string;
  latitude: number;
  longitude: number;
  altitudeFt: number;
  onGround?: boolean;
  groundSpeedKt: number;
  trackDeg: number;
  verticalRateFpm?: number;
}

/** Degrees of latitude and longitude an aircraft at `latitude` covers a second at `groundSpeedKt` on `trackDeg`. */
function stepPerSecond(latitude: number, groundSpeedKt: number, trackDeg: number): [number, number] {
  const metres = (groundSpeedKt * 1852) / 3600;
  const t = (trackDeg * Math.PI) / 180;
  const north = (metres * Math.cos(t)) / 111_320;
  const east = (metres * Math.sin(t)) / (111_320 * Math.cos((latitude * Math.PI) / 180));
  return [north, east];
}

/**
 * Answers the aircraft's /api/hex reads with it flying straight from where `from` puts it at the first read, at
 * its speed and track. Returns where it is now (read it to place a lookup or a check).
 */
export async function stubFlyingHex(page: Page, from: StubAircraft): Promise<() => StubAircraft> {
  const t0 = Date.now() / 1000;
  const [north, east] = stepPerSecond(from.latitude, from.groundSpeedKt, from.trackDeg);
  const now = (): StubAircraft => {
    const dt = Date.now() / 1000 - t0;
    return { ...from, latitude: from.latitude + dt * north, longitude: from.longitude + dt * east };
  };
  await stubApi(page, `/api/hex/${from.hex}`, (r) => {
    const a = now();
    const aircraft = { id: a.hex, callsign: a.callsign, typeCode: a.typeCode ?? "A320", military: false, latitude: a.latitude, longitude: a.longitude, altitudeFt: a.altitudeFt, onGround: a.onGround ?? false, groundSpeedKt: a.groundSpeedKt, trackDeg: a.trackDeg, verticalRateFpm: a.verticalRateFpm ?? 0 };
    return r.fulfill({ json: { hex: a.hex, time: Date.now() / 1000, aircraft } });
  });
  return now;
}

/** Answers the /api/flight lookup for `callsign` with `body` (or what it returns at each lookup), or a 404 ("not airborne") with null. */
export async function stubFlightLookup(page: Page, callsign: string, body: Record<string, unknown> | (() => Record<string, unknown>) | null): Promise<void> {
  await stubApi(page, `/api/flight/${callsign}`, (r) => (body ? r.fulfill({ json: typeof body === "function" ? body() : body }) : r.fulfill({ status: 404, json: { error: "not airborne" } })));
}

/** Answers an API path with a status and no body, as an upstream failure would come through (a 502, a 503). */
export async function stubFailure(page: Page, path: string, status: number): Promise<void> {
  await stubApi(page, path, (r) => r.fulfill({ status, json: { error: `stubbed ${status}` } }));
}

/**
 * The en-route flight of the smokes (JBU1897) cruising west at 11,000 ft from 51 NM west of Atlanta, with no
 * route (the journey stays on the map), and the terrain answered flat. Returns where it is now.
 */
export async function stubEnRouteFlight(page: Page, { altitudeFt = 11_000, trackDeg = 270 }: { altitudeFt?: number; trackDeg?: number } = {}): Promise<() => StubAircraft> {
  await flatTerrainTiles(page);
  const at = await stubFlyingHex(page, { hex: HEX, callsign: CALLSIGN, latitude: 33.7, longitude: -85.4, altitudeFt, groundSpeedKt: 420, trackDeg, verticalRateFpm: altitudeFt > 30_000 ? 0 : 800 });
  // The lookup a Resume makes: where the flight is now, with no route (scripts/smoke-resume-follow.mjs answerFlight).
  await stubFlightLookup(page, CALLSIGN, () => {
    const a = at();
    return { hex: HEX, callsign: CALLSIGN, registration: null, typeCode: "A320", latitude: a.latitude, longitude: a.longitude, altitudeFt: a.altitudeFt, groundSpeedKt: a.groundSpeedKt, route: null };
  });
  return at;
}

/**
 * Tile stubs: the terrain (AWS Terrarium elevation tiles) answered with one flat tile 300 m up, so a 3D camera
 * needs no network for its ground. Returns the list of tiles asked for (scripts/lib/en-route.mjs flatTerrain).
 */
export const flatTerrainTiles = (page: Page): Promise<{ url: string; type: string }[]> => flatTerrain(page);
