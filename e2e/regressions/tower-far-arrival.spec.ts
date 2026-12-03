import { metresBetween, type MapHash, poll } from "../support/app";
import { expect, test } from "../support/test";

/**
 * The owner's bug (fixed in 8d330c2): the Tower camera on a far arrival ran away. towerFrame raised the eye
 * until the frame's top edge stayed within the horizon's reach, which no raise can do for an arrival more than
 * about 3 km out on final, so each pass looked steeper and climbed again: the Diorama drew only its fill, and
 * the map, which follows the Tower view, went to `#map=8.5/34.04/-79.81/-97/1`, hundreds of km east of Atlanta.
 *
 * On the frozen fixture: DAL1488 is an arrival far out from Atlanta.
 */

const ATL = { lat: 33.6367, lon: -84.4281 };
/** How far from Atlanta the map's view may sit with the Tower on, metres. */
const NEAR_M = 40_000;
/** The share of the Diorama's pixels that must differ from its commonest colour: a flat fill is about 0. */
const DRAWN = 0.05;

test.describe("the Tower camera on a far arrival @gpu", () => {
  test("draws the airport, and the map stays over it", async ({ app, page }) => {
    await app.open("fixture=1&flight=DAL1488");
    await expect(app.selectedCard.locator("h2")).toHaveText("DAL1488", { timeout: 60_000 });
    const tower = app.dioramaCameras.getByRole("button", { name: "Tower", exact: true });
    await tower.click();
    await expect(tower).toHaveAttribute("aria-pressed", "true");

    // The runaway took several passes: wait until the address's view holds still between two reads, then judge it.
    let last: MapHash | null = null;
    const settled = await poll(
      async () => {
        const before = last;
        last = await app.mapHash();
        return { before, now: last };
      },
      ({ before, now }) => !!before && !!now && Math.abs(before.lat - now.lat) < 1e-4 && Math.abs(before.lon - now.lon) < 1e-4 && before.zoom === now.zoom,
      { timeout: 60_000, every: 2_000, what: "the address's #map= view to hold still" },
    );
    const hash = settled.now!;
    const off = metresBetween(hash, ATL);
    const detail = await app.detail(page.getByRole("application").locator("canvas").first());

    expect.soft(off, `#map= stays within ${NEAR_M / 1000} km of ATL (${page.url().split("#")[1]})`).toBeLessThan(NEAR_M);
    expect.soft(detail, "the Diorama draws the airport, not a flat fill").toBeGreaterThan(DRAWN);
  });
});
