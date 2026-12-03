import { shiftWallClock } from "../support/clock";
import { expect, test } from "../support/test";

/**
 * Fragile spots, each a bug the app could quietly bring back, on the frozen fixture:
 *
 * - midnight: a clock built with `hour12: false` reads "24:05" in some engines; the TimeBar must read 00:05
 *   (clock.ts names the hour cycle), on the map in the reader's zone and in a Diorama in the airport's;
 * - `#map=` with a pitch past the map's 78 degrees (79 to 110): read as no view at all (camera.ts MAX_PITCH,
 *   mapHashCamera, as the page opens), never handed to the map, which would throw or tilt under the ground;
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
      // A whole Aircraft as /api/traffic answers it (src/lib/traffic.ts), as diorama-cameras.spec.ts stubs it.
      const aircraft = { id: "a1b2c3", callsign: "TST123", registration: null, typeCode: "A320", military: false, category: "A3", latitude: 33.6405, longitude: -84.4277, x: 37, y: 423, altitudeFt: 0, onGround: true, groundSpeedKt: 12, trackDeg: 90, verticalRateFpm: 0, positionAge: 0, source: "adsb_icao", squawk: null };
      await page.context().route("**/api/**", (route) => route.fulfill({ status: 503, json: { error: "stubbed" } }));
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
});

test.describe("a #map= pitch the map cannot show", () => {
  for (const pitch of [79, 86, 110]) {
    test(`pitch ${pitch} is read as no view: no error, and the map never tilted past 78`, async ({ app, page, consoleProblems }) => {
      await app.open("fixture=1", { hash: `#map=8/33.64/-84.43/20/${pitch}` });
      // Either the page opens on the map or on the airport's Diorama; whichever it is decides once it has drawn.
      await page.locator("main[data-on-map], #movements-rows li").first().waitFor({ state: "attached", timeout: 60_000 });
      const onMap = await app.onMap();
      if (pitch >= 86) {
        // Past the map's 78 the page drops the address's view as it opens (camera.ts mapHashCamera, withoutBadMapHash; share-link.ts's
        // own limit of 85 is never reached on a load): from 86 on no map is made from it, and the Diorama shows, drawn.
        expect.soft(onMap, `pitch ${pitch}: the address's view is dropped, the page opens on the Diorama`).toBe(false);
        await app.waitForDiorama();
        const detail = await app.drawn(page.getByRole("application").locator("canvas").first());
        expect.soft(detail, `pitch ${pitch}: the Diorama draws the airport, not a flat fill (${detail.toFixed(3)})`).toBeGreaterThan(0.05);
        await expect.soft(app.pickerButton, `pitch ${pitch}: the Diorama is Atlanta's`).toHaveAccessibleName("ATL, change airport");
      } else if (onMap) {
        const s = await app.map();
        expect.soft(s?.pitch ?? 0, "the map's pitch stays within 78").toBeLessThanOrEqual(78);
      } else {
        await app.waitForDiorama();
      }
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
