import { poll, steady } from "../support/app";
import { stubApi, stubFlightLookup, stubFlyingHex } from "../support/stubs";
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

  test("Journey: DAL1488 descending into Atlanta, looked up with Memphis to Los Angeles, is followed with its destination unknown", async ({ app, page }) => {
    test.setTimeout(180_000);
    // DAL1488 in the fixture's sky: 3,200 ft, 9 NM west of Atlanta, descending on 115 (adsblol_atl.json), with no recorded route.
    await stubFlyingHex(page, { hex: "ad6040", callsign: "DAL1488", typeCode: "B739", latitude: 33.65913, longitude: -84.594727, altitudeFt: 3_200, groundSpeedKt: 217, trackDeg: 114.79, verticalRateFpm: -512 });
    let lookups = 0;
    await stubApi(page, "/api/flight/DAL1488", (r) => {
      lookups++;
      return r.fulfill({ json: { hex: "ad6040", callsign: "DAL1488", registration: null, typeCode: "B739", latitude: 33.65913, longitude: -84.594727, altitudeFt: 3_200, groundSpeedKt: 217, route: NEXT_LEG } });
    });
    await app.open("fixture=1");
    await app.waitForDiorama();
    const row = page.locator("#movements-list li button", { hasText: "DAL1488" }).first();
    // The list re-sorts as the card opens: clicked again until its card shows.
    await expect(async () => {
      if (!(await app.selectedCard.count())) await row.click();
      await expect(app.selectedCard.locator("h2")).toHaveText("DAL1488", { timeout: 3_000 });
    }).toPass({ timeout: 30_000 });
    await app.follow();
    const journey = page.locator("[data-journey]").first();
    await expect(journey, "Follow starts DAL1488's journey").toBeAttached({ timeout: 30_000 });
    // The route is judged once the lookup has answered: then the way's line (its two ends) holds still.
    await poll(async () => lookups, (n) => n > 0, { timeout: 30_000, what: "the journey's route lookup" });
    const way = journey.locator("p").first();
    await steady(async () => (await way.innerText()).replace(/\s+/g, " "), "the Journey's way once the lookup has answered");
    const shown = (await page.locator("[data-journey], [data-landing]").allInnerTexts()).join(" ").replace(/\s+/g, " ");
    expect.soft(shown, "the Journey and its Landing line name neither end of the next leg").not.toMatch(/\bMEM\b|\bLAX\b|Los Angeles|Memphis/);
    // The way's line: from, the bar, "to" for a screen reader, then the destination, "?" when unknown.
    await expect(way.locator("span").last(), `the Journey says its destination is unknown (${shown})`).toHaveText("?");
  });
});
