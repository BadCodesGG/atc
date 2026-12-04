import { anyApi, makeAircraft } from "../support/aircraft";
import { poll } from "../support/app";
import { shiftWallClock } from "../support/clock";
import { drawnLonLat, selectOnMap } from "../support/fiber";
import { CALLSIGN, flatTerrainTiles, HEX, stubApi, stubFlightLookup } from "../support/stubs";
import { expect, test } from "../support/test";

/**
 * Fragile spots, each a bug the app could quietly bring back, on the frozen fixture:
 *
 * - midnight: a clock built with `hour12: false` reads "24:05" in some engines; the TimeBar must read 00:05
 *   (clock.ts names the hour cycle), on the map in the reader's zone and in a Diorama in the airport's, and the
 *   Journey card's ETA in its destination's zone (journey-view.ts);
 * - `#map=` with a pitch past the map's 78 degrees (79 to 110): refused as the page opens (camera.ts MAX_PITCH,
 *   mapHashCamera), never handed to the map, which would throw or tilt under the ground: the Diorama shows;
 * - the address written before the router patches the history (page-address.ts write): a parameter the page
 *   drops at load (`camera=`) stays dropped through a later navigation and Back.
 *
 * Drone giving way to Orbit when the selection clears is in diorama-cameras.spec.ts.
 */

const pageErrors = (problems: string[]) => problems.filter((p) => p.startsWith("pageerror:"));

test.describe("midnight on the TimeBar", () => {
  test.use({ timezoneId: "America/New_York" });

  test("five past midnight reads 00:05 on the map, never 24:05", async ({ app, page }) => {
    // 05:05 UTC on a summer night is 01:05 EDT; 04:05 UTC is 00:05 EDT.
    await shiftWallClock(page, "2026-07-15T04:05:00Z");
    await app.open("fixture=1", { hash: "#map=8/40.7/-80.1" });
    await app.waitForMap();
    await expect(app.clock, "the map's clock is the reader's own").toHaveAttribute("title", /^Your local time/);
    await expect(app.clock, "it reads 00:0x after midnight").toContainText(/^00:0\d/);
    await expect(app.clock).not.toContainText(/^24:/);
  });

  // The Diorama's clock is the feed's time in the airport's zone (atc-app.tsx drawnTime): a live page, its feed
  // stubbed with one aircraft at Atlanta, its time running from five past midnight there. Every other API call is
  // answered 503 (weather included, so no sun time moves the clock), which the console logs: held to no check here.
  test.describe("in Atlanta's Diorama", () => {
    test.use({ cleanConsole: false });

    test("five past midnight at Atlanta reads 00:05 in its Diorama, never 24:05", async ({ app, page }) => {
      test.setTimeout(180_000);
      // 04:05 UTC on a summer night is 00:05 EDT, Atlanta's time and the device's.
      const MIDNIGHT = "2026-07-15T04:05:00Z";
      await shiftWallClock(page, MIDNIGHT);
      const from = Date.parse(MIDNIGHT) / 1000;
      const t0 = Date.now() / 1000;
      const aircraft = makeAircraft();
      await page.context().route(anyApi, (route) => route.fulfill({ status: 503, json: { error: "stubbed" } }));
      await page.route(
        (url) => url.pathname === "/api/traffic/atl",
        (route) => {
          // Taxiing east a few centimetres a second, so it is listed as moving (a still aircraft off the gates lists no row).
          const moved = (Date.now() / 1000 - t0) * 1e-6;
          return route.fulfill({ json: { airport: "atl", time: from + (Date.now() / 1000 - t0), aircraft: [{ ...aircraft, longitude: aircraft.longitude + moved, x: aircraft.x + moved * 92_700 }], routes: {} } });
        },
      );
      await page.goto("/");
      await app.waitForDiorama();
      await expect(app.clock, "the Diorama's clock is the airport's").toHaveAttribute("title", /^Local time at the airport/, { timeout: 60_000 });
      await expect(app.clock, "it reads 00:0x after midnight at Atlanta").toContainText(/^00:0\d/, { timeout: 30_000 });
      await expect(app.clock).not.toContainText(/^24:/);
    });
  });

  // The Journey card's ETA is the feed's time plus the time to go, in the destination's zone (journey-view.ts): the
  // followed flight's /api/hex reads carry a feed time running from two minutes to midnight at Atlanta, and the flight
  // is some 50 km out, so it lands a few minutes past midnight there.
  test("an ETA just past midnight at Atlanta reads 00:xx on the Journey card, never 24:xx", async ({ app, page }) => {
    test.setTimeout(240_000);
    // 03:58 UTC on a summer night is 23:58 EDT, Atlanta's time and the device's.
    const LATE = "2026-07-15T03:58:00Z";
    await shiftWallClock(page, LATE);
    const from = Date.parse(LATE) / 1000;
    const t0 = Date.now() / 1000;
    const INTO_ATL = {
      origin: { code: "MEM", city: "Memphis", country: "US", latitude: 35.0424, longitude: -89.9767 },
      destination: { code: "ATL", city: "Atlanta", country: "US", latitude: 33.6367, longitude: -84.4281 },
    };
    /** West of Atlanta at 6,000 ft, east at 250 kt (about 0.0013 degrees of longitude a second there), descending. */
    const START = { latitude: 33.66, longitude: -84.98 };
    const EAST_DEG_S = (250 * 1852) / 3600 / (111_320 * Math.cos((START.latitude * Math.PI) / 180));
    await flatTerrainTiles(page);
    await stubFlightLookup(page, CALLSIGN, { hex: HEX, callsign: CALLSIGN, registration: null, typeCode: "A320", ...START, altitudeFt: 6_000, groundSpeedKt: 250, route: INTO_ATL });
    await app.open("fixture=1", { hash: "#map=7/33.7/-85.3" });
    await app.waitForMap();
    await poll(() => drawnLonLat(page, HEX), (p) => !!p, { timeout: 30_000, what: "the en-route flight drawn" });
    await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
    await expect(app.selectedCard.locator("h2"), `the map picked ${CALLSIGN}`).toHaveText(CALLSIGN, { timeout: 15_000 });
    const followed = Date.now() / 1000;
    await stubApi(page, `/api/hex/${HEX}`, (r) => {
      const now = Date.now() / 1000;
      const aircraft = { id: HEX, callsign: CALLSIGN, typeCode: "A320", military: false, latitude: START.latitude, longitude: START.longitude + (now - followed) * EAST_DEG_S, altitudeFt: 6_000, onGround: false, groundSpeedKt: 250, trackDeg: 90, verticalRateFpm: -700 };
      return r.fulfill({ json: { hex: HEX, time: from + (now - t0), aircraft } });
    });
    await app.follow();
    await expect(app.journeyCard, "Follow starts the journey on the map").toBeVisible({ timeout: 30_000 });
    const eta = app.journeyCard.locator("dl > div").filter({ has: page.locator("dt", { hasText: /^ETA$/ }) }).locator("dd").first();
    await expect(eta, "the Journey card gives an ETA, Atlanta's time just past midnight").toHaveText(/^00:\d\d$/, { timeout: 90_000 });
    await expect(eta).not.toHaveText(/^24:/);
  });
});

test.describe("a #map= pitch the map cannot show", () => {
  for (const pitch of [79, 86, 110]) {
    test(`pitch ${pitch} is refused: the page opens on the Diorama, drawn, with no error and no pitch past 78 in the address`, async ({ app, page, consoleProblems }) => {
      await app.open("fixture=1", { hash: `#map=8/33.64/-84.43/20/${pitch}` });
      await page.locator("main[data-on-map], #movements-rows li").first().waitFor({ state: "attached", timeout: 60_000 });
      // Past the map's 78 the page drops the address's view as it opens (camera.ts MAX_PITCH, mapHashCamera,
      // withoutBadMapHash in map-start.ts): no map is made from it, and the airport's Diorama shows, drawn.
      expect.soft(await app.onMap(), `pitch ${pitch}: the address's view is refused, the page opens on the Diorama`).toBe(false);
      await app.waitForDiorama();
      const detail = await app.drawn(page.getByRole("application").locator("canvas").first());
      expect.soft(detail, `pitch ${pitch}: the Diorama draws the airport, not a flat fill (${detail.toFixed(3)})`).toBeGreaterThan(0.05);
      await expect.soft(app.pickerButton, `pitch ${pitch}: the Diorama is Atlanta's`).toHaveAccessibleName("ATL, change airport");
      const hash = await app.mapHash();
      expect.soft(hash?.pitch ?? 0, `the address carries no pitch past 78 (${page.url().split("#")[1] ?? "no hash"})`).toBeLessThanOrEqual(78);
      expect(pageErrors(consoleProblems), "no uncaught page error").toEqual([]);
    });
  }

  test("pitch 78, the limit, is read and kept", async ({ app }) => {
    // Past 78 the page drops the view and opens on its airport's Diorama; at the limit the map opens on it.
    await app.open("fixture=1", { hash: "#map=12/33.64/-84.43/20/78" });
    await app.waitForMap();
    const s = await app.waitForMapState((m) => m.pitch > 60, { timeout: 30_000, what: "the map tilted as the address says" });
    expect.soft(s.pitch, "the map takes pitch 78").toBeGreaterThan(75);
  });
});

test.describe("the address written before the router is ready", () => {
  test("a camera= the page drops at load stays dropped through another airport and Back", async ({ app, page }) => {
    await app.open("fixture=1&flight=DAL1488&camera=tower");
    await app.waitForDiorama();
    await expect.poll(() => new URL(page.url()).searchParams.has("camera"), { message: "camera= is dropped once taken up", timeout: 30_000 }).toBe(false);
    expect.soft(new URL(page.url()).searchParams.get("fixture"), "... the rest of the address kept").toBe("1");
    await app.pickAirport("BTP");
    await expect.poll(() => new URL(page.url()).searchParams.get("airport"), { message: "the picker writes the new airport", timeout: 30_000 }).toBe("btp");
    expect.soft(new URL(page.url()).searchParams.has("camera"), "camera= does not come back with the router's write").toBe(false);
    await page.goBack();
    await expect.poll(() => new URL(page.url()).searchParams.get("airport"), { message: "Back returns to Atlanta", timeout: 30_000 }).not.toBe("btp");
    expect.soft(new URL(page.url()).searchParams.has("camera"), "camera= does not come back on Back").toBe(false);
  });
});
