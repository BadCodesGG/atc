import { expect, test } from "../support/test";

/**
 * The World map waited for MapLibre's "load" before it read the airports' counts and the recorded routes. "load" comes
 * only once every tile in view has come and nothing drawn is still being worked out: a slow tile host, or a busy
 * machine, held both back for as long. Here the base map's tiles never come at all.
 */

/** AAL972 (hex adacfd), the fixture's routed aircraft in the air: DFW to AUS. */
const CALLSIGN = "AAL972";

test("with the base map's tiles never coming, the airports in view have their counts and a flight's card its route", async ({ app, page }) => {
  await page.route("https://tiles.openfreemap.org/planet/**/*.pbf", () => {});
  await app.open("fixture=1", { hash: "#map=7/32.3/-97.1" });
  await app.waitForMap();
  const airports = page.locator("[data-airports] li");
  await expect(airports.filter({ hasText: "DFW" }), "DFW is listed with its aircraft counted").toContainText(/\d+ aircraft/, { timeout: 30_000 });

  await app.open(`fixture=1&flight=${CALLSIGN}`, { hash: "#map=7/32.3/-97.1" });
  await expect(app.selectedCard.locator("h2")).toHaveText(CALLSIGN, { timeout: 60_000 });
  await expect(app.selectedCard.locator("[data-route]"), "the card names the flight's route").toContainText("DFW", { timeout: 30_000 });
});
