import type { BrowserContext, Page } from "@playwright/test";
import atl from "../../src/lib/__fixtures__/metar_atl.json";
import { type Metar, parseMetarResponse } from "../../src/lib/metar";

/**
 * The page's live weather (`/api/weather/<airport>`, the airport's METAR) answered from here on the sw and gpu
 * lanes, so no spec reaches aviationweather.gov through the server: the real feed has no report for some fields
 * and drops out now and then, and a test's result would hang on it. test.ts registers it on every test's context
 * (its `offlineWeather`); a route a spec adds on its page runs first, so a spec's own weather still wins. The live
 * lane keeps the real feed.
 */

/** The wind the default answer carries, from the west: what most specs flew under before the stub. */
const DEFAULT_WIND_DEG = 270;

/** A whole METAR as the route answers it (Atlanta's recorded report, its station renamed), with a steady 8 kt wind from `directionDeg`. */
export function weatherFor(airport: string, directionDeg = DEFAULT_WIND_DEG): Metar {
  return {
    ...parseMetarResponse(atl, "KATL"),
    station: `K${airport.toUpperCase()}`,
    wind: { directionDeg, speedKt: 8, gustKt: null, variable: false, range: null },
  };
}

/**
 * Answers every `/api/weather/<airport>` with `weatherFor(airport, directionDeg)`: on a page, or on a whole
 * context (every page it opens; a page's own route still runs first).
 */
export async function stubWeather(target: Page | BrowserContext, directionDeg = DEFAULT_WIND_DEG): Promise<void> {
  await target.route(
    (url) => url.pathname.startsWith("/api/weather/"),
    (route) => {
      const airport = new URL(route.request().url()).pathname.slice("/api/weather/".length);
      return route.fulfill({ json: weatherFor(airport, directionDeg) });
    },
  );
}
