import { poll, steady } from "../support/app";
import { drawnLonLat, journeyLonLat, journeyOrigin, selectOnMap, setMapRoute } from "../support/fiber";
import { CALLSIGN, flatTerrainTiles, HEX, stubApi, stubFlightLookup, stubFlyingHex } from "../support/stubs";
import { expect, test } from "../support/test";
import { searchFor } from "../chrome/chrome";

/**
 * The owner's bug (plan item 12): adsbdb files a route under the callsign, which flies several legs a day, so the
 * lookup for an aircraft descending into Atlanta could give its NEXT leg: DAL1350 low west of Atlanta showed "MEM to
 * LAX, Landing LAX". A route the aircraft is not on is no route (route-fit.ts): the search's Flight elsewhere row
 * shows none (fixed in 974c8b2, search.ts remoteSummary), and a followed arrival's Journey says its destination is
 * unknown (journey-follow.ts judgeRoute).
 */

const end = (code: string, city: string, latitude: number, longitude: number) => ({ code, city, country: "US", latitude, longitude });
/** The next leg adsbdb gives: Memphis to Los Angeles, which Atlanta lies 500 km past Memphis the wrong way along. */
const NEXT_LEG = { origin: end("MEM", "Memphis", 35.0424, -89.9767), destination: end("LAX", "Los Angeles", 33.9425, -118.408) };
/**
 * A leg from an airport with no Diorama (Mexico City) into one with (Atlanta). Mexico City is left unplaced, so the
 * leg is judged by Atlanta alone (route-fit.ts placeOf): the map's card keeps it wherever the fixture draws the
 * flight (off the line of a placed leg there), as a real arrival's card keeps its route.
 */
const FROM_MEXICO = { origin: { code: "MEX", city: "Mexico City", country: "MX" }, destination: end("ATL", "Atlanta", 33.6367, -84.4281) };

test.describe("a callsign's next leg is not the aircraft's route", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("search: DAL1350 low west of Atlanta, looked up with Memphis to Los Angeles, shows no route on its Flight elsewhere row", async ({ app, page }) => {
    // Not in the fixture's sky, so search asks the feed.
    await stubFlightLookup(page, "DAL1350", { hex: "a1b2c4", callsign: "DAL1350", registration: null, typeCode: "B739", latitude: 33.68, longitude: -84.86, altitudeFt: 9_000, groundSpeedKt: 250, route: NEXT_LEG });
    await app.open("fixture=1", { hold: false });
    await app.waitForDiorama();
    await searchFor(page, "DAL1350");
    const row = page.getByRole("group", { name: "Flight elsewhere" }).getByRole("option").first();
    await expect(row, "the looked-up flight is offered under Flight elsewhere, named, with its height").toContainText(/DAL1350[\s\S]*9,000 ft/, { timeout: 10_000 });
    await expect(row, "its row does not give the next leg as its route").not.toContainText("MEM → LAX");
    await expect(row, "nor either end of it").not.toContainText(/\bMEM\b|\bLAX\b/);
  });

  test("Journey: a flight descending into Atlanta, looked up with Memphis to Los Angeles, is followed with its destination unknown", async ({ app, page }) => {
    test.setTimeout(180_000);
    // A journey is the World map's (followed in a Diorama, only its camera follows), and the map follows only a flight it
    // draws: the en-route flight of the fixture's sky (stubs.ts HEX), picked on the map as a flight first met there and,
    // once followed, placed by its /api/hex reads 15 NM west of Atlanta at 3,800 ft, descending east toward it.
    await flatTerrainTiles(page);
    let lookups = 0;
    await stubApi(page, `/api/flight/${CALLSIGN}`, (r) => {
      lookups++;
      return r.fulfill({ json: { hex: HEX, callsign: CALLSIGN, registration: null, typeCode: "A320", latitude: 33.66, longitude: -84.72, altitudeFt: 3_800, groundSpeedKt: 210, route: NEXT_LEG } });
    });
    await app.open("fixture=1", { hash: "#map=7/33.7/-85.3" });
    await app.waitForMap();
    await poll(() => drawnLonLat(page, HEX), (p) => !!p, { timeout: 30_000, what: "the en-route flight drawn" });
    await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
    await expect(app.selectedCard.locator("h2"), `the map picked ${CALLSIGN}`).toHaveText(CALLSIGN, { timeout: 15_000 });
    await stubFlyingHex(page, { hex: HEX, callsign: CALLSIGN, latitude: 33.66, longitude: -84.72, altitudeFt: 3_800, groundSpeedKt: 210, trackDeg: 95, verticalRateFpm: -700 });
    const before = lookups;
    await app.follow();
    const journey = page.locator("[data-journey]").first();
    await expect(journey, `Follow starts ${CALLSIGN}'s journey`).toBeAttached({ timeout: 30_000 });
    // The journey has the flight where the stub puts it, west of Atlanta: the next leg is judged against that fix.
    await poll(() => journeyLonLat(page), (p) => !!p && Math.abs(p[0] + 84.7) < 0.15 && Math.abs(p[1] - 33.66) < 0.1, { timeout: 30_000, what: "the journey's fix at the stubbed position, west of Atlanta" });
    // The route is judged once the journey's own lookup has answered (not the map's, at the pick): then the way's line holds still.
    await poll(async () => lookups, (n) => n > before, { timeout: 30_000, what: "the journey's route lookup, after Follow" });
    const way = journey.locator("p").first();
    await steady(async () => (await way.innerText()).replace(/\s+/g, " "), "the Journey's way once the lookup has answered");
    const shown = (await page.locator("[data-journey], [data-landing]").allInnerTexts()).join(" ").replace(/\s+/g, " ");
    expect.soft(shown, "the Journey and its Landing line name neither end of the next leg").not.toMatch(/\bMEM\b|\bLAX\b|Los Angeles|Memphis/);
    // The way's line: from, the bar, "to" for a screen reader, then the destination, "?" when unknown.
    await expect(way.locator("span").last(), `the Journey says its destination is unknown (${shown})`).toHaveText("?");
  });

  test("origin: a flight from Mexico City (no Diorama) followed near Atlanta, its destination, is not given Atlanta as its origin", async ({ app, page }) => {
    test.setTimeout(180_000);
    // The en-route flight of the fixture's sky (stubs.ts HEX), looked up with Mexico City to Atlanta and, once followed,
    // placed by its /api/hex reads 15 NM west of Atlanta at 3,800 ft, descending east toward it: on that leg, near its end.
    // MEX is not built, so the Journey needs a stand-in origin (route-fit.ts mapFollowOrigin): never the destination.
    await flatTerrainTiles(page);
    // Should the journey look the flight up again, it is given the same leg.
    await stubFlightLookup(page, CALLSIGN, { hex: HEX, callsign: CALLSIGN, registration: null, typeCode: "A320", latitude: 33.66, longitude: -84.72, altitudeFt: 3_800, groundSpeedKt: 210, route: FROM_MEXICO });
    await app.open("fixture=1", { hash: "#map=7/33.7/-85.3" });
    await app.waitForMap();
    await poll(() => drawnLonLat(page, HEX), (p) => !!p, { timeout: 30_000, what: "the en-route flight drawn" });
    // The map's own route for the flight, as its feed would have filed it (the map learns routes from its region reads).
    await setMapRoute(page, CALLSIGN, FROM_MEXICO);
    await selectOnMap(page, HEX);
    await expect(app.selectedCard.locator("h2"), `the map picked ${CALLSIGN}`).toHaveText(CALLSIGN, { timeout: 15_000 });
    // The precondition: the map's card takes the route (it fits where the map draws the flight), so Follow is given it.
    await expect(app.selectedCard, "the map's card gives the route, Mexico City to Atlanta").toContainText(/MEX[\s\S]*ATL/, { timeout: 15_000 });
    await stubFlyingHex(page, { hex: HEX, callsign: CALLSIGN, latitude: 33.66, longitude: -84.72, altitudeFt: 3_800, groundSpeedKt: 210, trackDeg: 95, verticalRateFpm: -700 });
    await app.follow();
    const journey = page.locator("[data-journey]").first();
    await expect(journey, `Follow starts ${CALLSIGN}'s journey`).toBeAttached({ timeout: 30_000 });
    await poll(() => journeyLonLat(page), (p) => !!p && Math.abs(p[0] + 84.7) < 0.15 && Math.abs(p[1] - 33.66) < 0.1, { timeout: 30_000, what: "the journey's fix at the stubbed position, west of Atlanta" });
    const way = journey.locator("p").first();
    await steady(async () => (await way.innerText()).replace(/\s+/g, " "), "the Journey's way once the lookup has answered");
    const origin = await journeyOrigin(page);
    expect(origin, "the journey holds an origin").not.toBeNull();
    expect.soft(origin!.code, `the journey's origin is a stand-in, never Atlanta, its destination (${JSON.stringify(origin)})`).not.toBe("atl");
    expect.soft(origin!.known, "the stand-in is not taken for the route's origin").toBe(false);
    await expect.soft(way.locator("span").first(), "the Journey's way still says it set out from Mexico City").toHaveText("MEX");
    await expect.soft(way.locator("span").last(), "and is going to Atlanta").toHaveText("ATL");
    expect.soft(await app.onMap(), "the page stays on the map: it does not land on Atlanta's Diorama as the flight's origin").toBe(true);
  });
});
