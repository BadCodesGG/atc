import recording from "../../src/lib/__fixtures__/adsblol_atl.json" with { type: "json" };
import { poll } from "../support/app";
import { shiftWallClock } from "../support/clock";
import { drawnLonLat, journeyLonLat, selectOnMap } from "../support/fiber";
import { CALLSIGN, flatTerrainTiles, HEX, stubFlightLookup, stubFlyingHex } from "../support/stubs";
import { expect, test } from "../support/test";

/**
 * The owner's bug (fixed in 14f11fd): on the World map the TimeBar's clock followed whichever airport was last
 * on show, so a map over Pittsburgh read Atlanta's (or Anchorage's) zone. Owner decision, 2026-12-02: the map
 * shows the reader's own local time and zone, titled "Your local time"; a Diorama keeps the airport's.
 *
 * The device is in Europe/London on a winter day (GMT is London's zone only in winter), its wall clock moved
 * there with the time still running. The Diorama is the frozen fixture's, so its zone is Atlanta's at the
 * moment that recording was made, worked out here rather than written in.
 */

/** A winter afternoon: London is on GMT. */
const WINTER = "2027-01-15T15:00:00Z";
/** Atlanta's zone abbreviation at the fixture's frozen moment, as the app's zoneAbbreviation reads it (en-US, short). */
const ATL_ZONE = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "short" }).formatToParts(new Date(recording.now)).find((p) => p.type === "timeZoneName")!.value;

test.use({ timezoneId: "Europe/London" });

test.describe("the TimeBar's clock: the reader's time on the map, the airport's in a Diorama @gpu", () => {
  test.beforeEach(async ({ page }) => {
    await shiftWallClock(page, WINTER);
  });

  test("the map over Pittsburgh shows the reader's own time, GMT", async ({ app }) => {
    await app.open("fixture=1", { hash: "#map=8/40.7/-80.1" });
    await app.waitForMap();
    await expect(app.clock).toHaveAttribute("title", "Your local time (GMT)");
    await expect(app.clock).toContainText("GMT");
    await expect(app.clock).toContainText(/^1[45]:\d\d/);
  });

  test("Atlanta's Diorama shows the airport's zone, and zooming out to the map returns to GMT", async ({ app, page }) => {
    await app.open("fixture=1");
    await app.waitForDiorama();
    await expect(app.clock).toHaveAttribute("title", `Local time at the airport (${ATL_ZONE})`);
    await expect(app.clock).toContainText(ATL_ZONE);

    // Out past the Diorama's farthest view, to the map, with the view's own Zoom out.
    const zoomOut = page.getByRole("group", { name: "Zoom" }).getByRole("button", { name: "Zoom out" });
    await expect(async () => {
      if (!(await app.onMap())) await zoomOut.click();
      expect(await app.onMap()).toBe(true);
    }).toPass({ timeout: 60_000, intervals: [500, 1_000] });
    await expect(app.clock).toHaveAttribute("title", "Your local time (GMT)");
    await expect(app.clock).toContainText("GMT");
  });
});

/**
 * A followed flight crossing a time-zone line on the map: the en-route flight (stubs.ts), picked in the fixture's sky
 * and, once followed, placed by the stub in Alabama on Central time and flown east across the state line into Georgia
 * on Eastern time. The map's
 * clock is the reader's all the way, never the zone under the flight. The device's wall clock runs as it is, so the
 * stub's feed times agree with it: London's zone is the one Intl gives for now (GMT in winter, BST in summer).
 */
test.describe("the TimeBar's clock across a followed flight's time-zone change @gpu", () => {
  const READER_ZONE = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/London", timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")!.value;
  /** The Alabama-Georgia line at latitude 33.7, near enough: west of it Central time, east Eastern. */
  const STATE_LINE = -85.37;

  test("followed east from Central into Eastern time, the map's clock stays the reader's", async ({ app, page }) => {
    test.setTimeout(300_000);
    await flatTerrainTiles(page);
    await stubFlightLookup(page, CALLSIGN, { callsign: CALLSIGN, route: null });
    await app.open("fixture=1", { hash: "#map=7/33.7/-85.3" });
    await app.waitForMap();
    await poll(() => drawnLonLat(page, HEX), (p) => !!p, { timeout: 30_000, what: "the en-route flight drawn" });
    await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
    await expect(app.selectedCard).toBeVisible({ timeout: 15_000 });
    // The fixture draws it east of Atlanta; followed, it is placed by its /api/hex reads: from 0.23 degrees west of the
    // line, east at 600 kt, across it in some 70 s and 0.15 degrees past it in under a minute more.
    await stubFlyingHex(page, { hex: HEX, callsign: CALLSIGN, latitude: 33.7, longitude: STATE_LINE - 0.23, altitudeFt: 11_000, groundSpeedKt: 600, trackDeg: 90 });
    await app.follow();
    await expect(app.journeyCard, "Follow starts the journey on the map").toBeVisible({ timeout: 30_000 });

    // Each read: the clock's title and its zone text, with where the journey has the flight.
    const clocks = new Set<string>();
    const lons: number[] = [];
    await poll(
      async () => {
        const title = await app.clock.getAttribute("title");
        const text = (await app.clock.textContent())?.replace(/[\d:\s]/g, "") ?? "";
        clocks.add(`${title} | ${text}`);
        const at = await journeyLonLat(page);
        if (at) lons.push(at[0]);
        return at;
      },
      // West of the line first (the journey's first fix may still be the fixture's, east of Atlanta), then well east of it.
      (at) => !!at && lons.some((l) => l < STATE_LINE) && at[0] > STATE_LINE + 0.15,
      { timeout: 240_000, every: 500, what: "the followed flight well east of the state line" },
    );
    expect(Math.min(...lons), `the clock was read with the flight west of the line, on Central time (from ${Math.min(...lons)})`).toBeLessThan(STATE_LINE);
    expect([...clocks], "the map's clock is the reader's on both sides of the line, never Central or Eastern time").toEqual([`Your local time (${READER_ZONE}) | ${READER_ZONE.replace(/[\d:\s]/g, "")}`]);
  });
});
