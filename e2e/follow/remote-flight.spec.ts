import { searchFor } from "../../scripts/lib/sheet.mjs";
import { stubApi } from "../support/stubs";
import { expect, test } from "../support/test";

/**
 * Ported from scripts/smoke-remote-flight.mjs: a flight found elsewhere. Searching a callsign that is not at the
 * airport on show asks the flight lookup (stubbed over ATL, so it never waits on adsb.lol); choosing the result
 * flies the map to that airport, lands, and has the flight selected. The page's first seconds on a software GPU
 * are long tasks during which typing is only queued, so the result is waited for, never an Enter pressed on nothing.
 */

test.describe("a flight found elsewhere by the search", () => {
  test("flies the map to its airport, lands, and has the flight selected", async ({ app, page }) => {
    await stubApi(page, "/api/flight/RPA4349", (route) =>
      route.fulfill({ json: { callsign: "RPA4349", registration: null, typeCode: "E170", latitude: 33.66, longitude: -84.43, altitudeFt: 1500, groundSpeedKt: 140, route: null } }),
    );
    await app.open("fixture=1&airport=pit");
    await expect(page.locator(".atc-title")).toContainText("PIT", { timeout: 30_000 });
    await page.locator("#movements-list").waitFor({ timeout: 30_000 });
    // The search's field is in the Sheet, opened from the top bar's search.
    await searchFor(page, "RPA4349");
    const open = page.getByRole("option").filter({ hasText: "Open ATL" });
    await expect(open, 'the search offers "Open ATL" for the flight').toBeVisible({ timeout: 60_000 });
    await page.locator("#atc-search").press("Enter");
    // The map flies there and lands on the Diorama, which then shows the card.
    await expect(page.locator(".atc-title")).toContainText("ATL", { timeout: 30_000 });
    await expect(page.locator("section[aria-label^='Selected flight'] h2").filter({ visible: true })).toHaveText("RPA4349", { timeout: 60_000 });
    await expect(app.main, "landed on the Diorama, not the map").not.toHaveAttribute("data-on-map", { timeout: 60_000 });
    expect(new URL(page.url()).searchParams.get("fixture"), "the fixture stays in the address").toBe("1");
  });
});
