import type { Locator, Page } from "@playwright/test";
import type { AppPage } from "../support/app";
import { drawnLonLat, selectOnMap } from "../support/fiber";
import { CALLSIGN, flatTerrainTiles, HEX, stubApi, stubFlightLookup } from "../support/stubs";
import { expect } from "../support/test";
import { stubWeather } from "./weather";

/** Following JBU1897 from the World map, answered by stubs: resume-matrix.spec.ts's and globe.spec.ts's start. */

/** ATL to DFW, its ends placed: JBU1897 climbing west 51 NM out of Atlanta is departing Atlanta and on the leg (routeFits). */
export const ROUTE = {
  origin: { code: "ATL", city: "Atlanta", country: "US", latitude: 33.6367, longitude: -84.4281 },
  destination: { code: "DFW", city: "Dallas-Fort Worth", country: "US", latitude: 32.8968, longitude: -97.038 },
};

/**
 * Answers JBU1897's hex reads (cruising west at 11,000 ft from `at()`, climbing 800 ft a minute), its lookup (at
 * `at()`, where the map draws it, with `route`) and the terrain tiles: resume-follow.spec.ts's answerFlight, with a
 * route to give.
 */
export async function answerFlight(page: Page, at: () => { latitude: number; longitude: number }, route: typeof ROUTE | null = null): Promise<void> {
  await flatTerrainTiles(page);
  const t0 = Date.now() / 1000;
  const where = () => ({ latitude: at().latitude, longitude: at().longitude - (Date.now() / 1000 - t0) * 0.0021 });
  await stubApi(page, `/api/hex/${HEX}`, (r) => {
    const now = Date.now() / 1000;
    const aircraft = { id: HEX, callsign: CALLSIGN, typeCode: "A320", military: false, ...where(), altitudeFt: 11000, onGround: false, groundSpeedKt: 420, trackDeg: 270, verticalRateFpm: 800 };
    return r.fulfill({ json: { hex: HEX, time: now, aircraft } });
  });
  await stubFlightLookup(page, CALLSIGN, () => ({ hex: HEX, callsign: CALLSIGN, registration: null, typeCode: "A320", ...at(), altitudeFt: 11000, groundSpeedKt: 420, route }));
}

/** Opens the map with JBU1897 answered (with `route`), selects it and follows it: returns the Journey card's camera switch. */
export async function followOnMap(app: AppPage, route: typeof ROUTE | null = null): Promise<Locator> {
  const page = app.page;
  let at = { latitude: 33.7, longitude: -85.4 };
  await answerFlight(page, () => at, route);
  await stubWeather(page, 270);
  await app.open("fixture=1", { hash: "#map=7/33.6/-84.4" });
  await app.waitForMap();
  await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
  // The lookup a Resume makes answers with where the fixture draws the flight, known only once the map draws it.
  const drawn = await drawnLonLat(page, HEX);
  if (drawn) at = { latitude: drawn[1], longitude: drawn[0] };
  await expect(app.selectedCard).toBeVisible({ timeout: 15_000 });
  await app.follow();
  await expect(app.enRouteCameras).toBeVisible({ timeout: 30_000 });
  return app.enRouteCameras;
}

