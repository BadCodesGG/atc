import { flatTerrainTiles } from "../support/stubs";
import { expect, test } from "../support/test";

/**
 * The live lane's first invariants, on the real feed with no fixture (plan item 11): a page opened straight on the
 * World map draws its base map (not an empty canvas) and shows the reader's own clock. Only what
 * holds whatever is in the sky is asserted.
 */

/** The share of the map's pixels that must differ from its commonest colour once it has drawn: an empty map is about 0. */
const DRAWN = 0.05;

test.describe("a map-first load on the live feed @live", () => {
  test("draws the base map, with the reader's clock", async ({ app, page }) => {
    await flatTerrainTiles(page);
    await app.open("", { hash: "#map=8/40.7/-80.1" });
    await app.waitForMap();
    const canvas = page.getByRole("region", { name: "World map of live air traffic" }).locator("canvas").first();
    await expect(canvas).toBeVisible();
    // Tiles stream in: the map draws once they have, so its detail is polled rather than read once.
    await expect.poll(() => app.detail(canvas), { timeout: 60_000, intervals: [2_000] }).toBeGreaterThan(DRAWN);
    await expect.poll(async () => (await app.map())?.zoom ?? 0, { timeout: 10_000 }).toBeGreaterThan(7);
    await expect(app.clock).toHaveAttribute("title", /^Your local time/);
  });
});
