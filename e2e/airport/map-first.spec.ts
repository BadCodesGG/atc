import { GLOBE } from "../support/fiber";
import { expect, test } from "../support/test";

/**
 * Plan item 11: a page opened straight on the World map (`/#map=8/40.7/-80.1`, no `?airport=`) draws its base
 * map: the clock builder's `next start` smoke showed an empty map (no roads, places or tiles) at 1440x900. The
 * map's own word that its tiles have loaded is read with what it has drawn of them (rendered features: roads,
 * water, places), and the canvas's pixels, at a desktop size and a phone's, on the fixture (sw) and the live feed.
 */

const SIZES = [
  { name: "1440x900", viewport: { width: 1440, height: 900 } },
  { name: "390x844", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
];
/** The share of the map's pixels unlike its commonest colour once drawn: an empty map is about 0. */
const DRAWN = 0.05;

/** The fewest base-map features (roads, water, places) on screen that count as a drawn base map. */
const MIN_FEATURES = 20;

/**
 * What the map has drawn: whether its tiles are loaded, how many features of its base map (OpenFreeMap's tiles, not the
 * app's own airports and aircraft) are on screen, and whether that is at least MIN_FEATURES.
 */
const DRAWN_STATE = `(() => { const g = ${GLOBE}; if (!g) return null; const m = g.map; const features = m.queryRenderedFeatures().filter((f) => f.source === "openfreemap").length; return { loaded: m.areTilesLoaded(), features, enough: features >= ${MIN_FEATURES} }; })()`;

for (const lane of [
  { tag: "", query: "fixture=1" },
  { tag: " @live", query: "" },
]) {
  for (const size of SIZES) {
    test.describe(`a map-first load at ${size.name}${lane.tag}`, () => {
      test.use({ viewport: size.viewport, isMobile: size.isMobile ?? false, hasTouch: size.hasTouch ?? false });

      test("draws the base map: tiles loaded, roads and places on screen, the canvas not empty", async ({ app, page }) => {
        test.setTimeout(120_000);
        await app.open(lane.query, { hash: "#map=8/40.7/-80.1" });
        await app.waitForMap();
        const canvas = page.getByRole("region", { name: "World map of live air traffic" }).locator("canvas").first();
        await expect(canvas).toBeVisible();
        // Polled on what is drawn, not on the map's word alone: a second after the page opens, before it has asked
        // for a tile, areTilesLoaded() is already true (nothing is loading) with no feature drawn; a read then saw 0
        // on a map that drew 400 and more a second or two later (gap 11, diagnosed in 10 loops on the live feed).
        await expect
          .poll(() => page.evaluate(DRAWN_STATE) as Promise<{ loaded: boolean; features: number; enough: boolean } | null>, {
            message: "the map's tiles load and its base map has features on screen (roads, water, places)",
            timeout: 60_000,
            intervals: [1_000],
          })
          .toMatchObject({ loaded: true, enough: true });
        await expect.poll(() => app.detail(canvas), { message: "the canvas shows a picture, not a flat fill", timeout: 30_000, intervals: [2_000] }).toBeGreaterThan(DRAWN);
        const s = await app.map();
        expect.soft(s && Math.abs(s.zoom - 8) < 0.6 && Math.abs(s.centre[1] - 40.7) < 0.2 && Math.abs(s.centre[0] + 80.1) < 0.2, `the map is where the address said (${JSON.stringify(s && { zoom: s.zoom, centre: s.centre })})`).toBe(true);
      });
    });
  }
}
