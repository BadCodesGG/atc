import { metresBetween } from "../support/app";
import { expect, test } from "../support/test";

/**
 * Plan item 10 (a live bug on production): the page opened on the World map with no `?airport=` has Atlanta as
 * its current airport, so picking ATL in the header's picker did nothing: the picker closed on a pick of the
 * airport it holds. On the map, a pick of that airport now lands on its Diorama, as a pick of any other does.
 */

const ATL = { lat: 33.6367, lon: -84.4281 };

test.describe("the airport picker on the World map @gpu", () => {
  test("picking the current airport (ATL, from a map-first load) lands on its Diorama", async ({ app, page }) => {
    await app.open("fixture=1", { hash: "#map=7/36.5/-80.5" });
    await app.waitForMap();
    await expect(app.pickerButton).toHaveAccessibleName("Map, change airport");

    await app.pickAirport("atl");

    // The Diorama shows: the map hands over, the header names the airport, and its movements are listed.
    await expect(app.main, "the Diorama is what shows, not the map").not.toHaveAttribute("data-on-map", { timeout: 60_000 });
    await expect(app.pickerButton).toHaveAccessibleName("ATL, change airport");
    await app.waitForDiorama(30_000);
    await expect(app.page.getByRole("application").first()).toBeVisible();
    // The map came down over Atlanta, and the address says so.
    const map = await app.map();
    expect(map && metresBetween({ lat: map.centre[1], lon: map.centre[0] }, ATL), "the map is over Atlanta").toBeLessThan(10_000);
    const airport = new URL(page.url()).searchParams.get("airport");
    expect(airport === null || airport === "atl", `the address is on Atlanta (airport=${airport})`).toBe(true);
  });
});
