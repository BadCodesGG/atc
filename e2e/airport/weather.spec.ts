import type { Page, Route } from "@playwright/test";
import { expect, test } from "../support/test";
import { stubApi } from "../support/stubs";
import { weatherFor } from "../support/weather";

/**
 * The airport's live weather (`/api/weather/<airport>`) when it has a report and when it has none. The METAR is
 * decoration (the wind line, the scene's sky): with none the page shows no wind and says nothing, as with a
 * missing photo. The route answers "no report" (aviationweather.gov down, or a field with no current report) as a
 * 200 `{ unavailable: true }` (route.ts), so the console stays clean; a 502 from in front of it (a proxy, an older
 * server) still leaves the page without weather, the only console line Chrome's own failed load.
 *
 * With no fixture, the page's other reads (traffic, status, the map's) are answered from here by their bare canonical paths (stubs.ts
 * `stubApi`): an empty sky and no delay programs.
 */

const empty = () => ({ time: Date.now() / 1000, aircraft: [], routes: {} });

/** Atlanta's Diorama reads answered with nothing moving, the weather by `weather`. */
async function stubApis(page: Page, weather: (route: Route) => Promise<void> | void): Promise<void> {
  await stubApi(page, "/api/weather/atl", weather);
  await stubApi(page, "/api/traffic/atl", (route) => route.fulfill({ json: empty() }));
  await stubApi(page, "/api/status", (route) => route.fulfill({ json: { airports: {} } }));
  // The World map's own reads, should it be on show before the Diorama covers it.
  await stubApi(page, "/api/counts", (route) => route.fulfill({ json: { counts: {} } }));
  await stubApi(page, "/api/region", (route) => {
    const q = new URL(route.request().url()).searchParams;
    return route.fulfill({ json: { cell: { latitude: Number(q.get("lat")), longitude: Number(q.get("lon")) }, time: Date.now() / 1000, aircraft: [] } });
  });
}

/** Opens Atlanta's Diorama on the live path (no fixture) and waits for its weather read and its (empty) lists. */
async function openAtlanta(page: Page, open: () => Promise<void>): Promise<void> {
  const read = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/weather/atl", { timeout: 60_000 });
  await open();
  await read;
  await page.getByText("No aircraft moving or at the gates.").first().waitFor({ timeout: 60_000 });
  // Measures time: a window in which the readout would show, were it going to (the answer is taken on the next tick).
  await page.waitForTimeout(2_000);
}

const weatherLine = (page: Page) => page.locator("[data-weather]");

test.describe("the airport's weather", () => {
  test("a report shows the wind", async ({ app, page }) => {
    // The control: the same page with a report draws the readout, so its absence below is the weather's, not the page's.
    await stubApis(page, (route) => route.fulfill({ json: weatherFor("atl") }));
    await openAtlanta(page, () => app.open("airport=atl"));
    await expect(weatherLine(page).first(), "the wind line shows").toHaveText(/Wind 270° 8 kt/, { timeout: 15_000 });
  });

  test("with no route of its own, a spec reads the suite's default weather (test.ts offlineWeather)", async ({ app, page }) => {
    // The page's own weather route passes the read on to the context's routes, where offlineWeather answers it.
    await stubApis(page, (route) => route.fallback());
    await openAtlanta(page, () => app.open("airport=atl"));
    await expect(weatherLine(page).first(), "the default stub's wind shows").toHaveText(/Wind 270° 8 kt/, { timeout: 15_000 });
  });

  test("no report (the route's unavailable answer): no wind, and a clean console", async ({ app, page }) => {
    await stubApis(page, (route) => route.fulfill({ json: { unavailable: true }, headers: { "Cache-Control": "public, s-maxage=30" } }));
    await openAtlanta(page, () => app.open("airport=atl"));
    await expect(weatherLine(page), "no wind line").toHaveCount(0);
    // consoleProblems (test.ts) fails the test on any console error or warning.
  });

  test.describe(() => {
    test.use({ cleanConsole: false });

    test("a 502 from in front of the route: no wind, and nothing in the console from the page itself", async ({ app, page, consoleProblems }) => {
      await stubApis(page, (route) => route.fulfill({ status: 502, json: { error: "weather unavailable" } }));
      await openAtlanta(page, () => app.open("airport=atl"));
      await expect(weatherLine(page), "no wind line").toHaveCount(0);
      const own = consoleProblems.filter((p) => !/Failed to load resource: the server responded with a status of 502/.test(p));
      expect(own, "no console problem but Chrome's own failed load").toEqual([]);
    });
  });
});
