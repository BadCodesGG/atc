import { GLOBE } from "../support/fiber";
import { expect, test } from "../support/test";

/**
 * Plan item 5, the globe: at zooms below 6 on a real GPU the World map is a globe (globe-map.ts globeCapable;
 * SwiftShader always gets Mercator, so this is the gpu lane's alone). The address's `#map=` view, the share
 * link, the fly-in to an airport and the zoom-out handover back to the map must all hold at globe zooms.
 */

const ATL = { lat: 33.6367, lon: -84.4281 };
/**
 * The map's projection at its zoom now, "globe" or "mercator". The style's (map-style.ts) is "mercator", or on a
 * capable GPU an expression on zoom, "vertical-perspective" (MapLibre's globe) up to 4.5 and Mercator from 6, so
 * the globe is that expression at a zoom under 6.
 */
const PROJECTION = `(() => { const g = ${GLOBE}; if (!g) return null; const p = g.map.getProjection ? g.map.getProjection() : g.map.getStyle().projection; const t = p ? p.type : "mercator"; if (t === "globe" || t === "vertical-perspective") return "globe"; return Array.isArray(t) && t.includes("vertical-perspective") && g.map.getZoom() < 6 ? "globe" : "mercator"; })()`;

test.describe("the globe @gpu-only", () => {
  test("a #map= view below zoom 6 opens on the globe, kept in the address and the share link", async ({ app, page }) => {
    await app.open("fixture=1", { hash: "#map=3.5/37/-90" });
    await app.waitForMap();
    await expect.poll(() => page.evaluate(PROJECTION), { message: "the map is a globe", timeout: 30_000 }).toBe("globe");
    const s = await app.waitForMapState((m) => m.zoom < 6, { what: "the map at a globe zoom" });
    expect.soft(Math.abs(s.zoom - 3.5), `the map opens at the address's zoom (${s.zoom})`).toBeLessThan(0.6);
    expect.soft(Math.abs(s.centre[1] - 37) < 1 && Math.abs(s.centre[0] + 90) < 1, `... and centre (${s.centre})`).toBe(true);
    await page.waitForTimeout(2_000);
    const hash = await app.mapHash();
    expect.soft(hash && hash.zoom < 6 && Math.abs(hash.lat - 37) < 1 && Math.abs(hash.lon + 90) < 1, `the address keeps the globe view (${page.url().split("#")[1]})`).toBe(true);

    await page.getByRole("button", { name: "Share this view" }).click();
    const link = new URL(await page.locator("section[aria-label='Share this view']").getByLabel("Link to this view").inputValue());
    const shared = /^#map=([\d.]+)\/(-?[\d.]+)\/(-?[\d.]+)/.exec(link.hash);
    expect.soft(shared && Number(shared[1]) < 6 && Math.abs(Number(shared[2]) - 37) < 1, `the share link holds the globe view (${link.hash})`).toBe(true);
    await page.keyboard.press("Escape");

    // Opened again from the link: the globe again, at the same view.
    const again = await page.context().newPage();
    await again.goto(link.href);
    await again.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
    await expect.poll(() => again.evaluate(PROJECTION), { message: "the shared link opens on the globe", timeout: 30_000 }).toBe("globe");
    await again.close();
  });

  test("from the globe, an airport picked flies in to its Diorama, and zooming out hands back to the map", async ({ app, page }) => {
    test.setTimeout(240_000);
    await app.open("fixture=1", { hash: "#map=3.5/37/-90" });
    await app.waitForMap();
    await expect.poll(() => page.evaluate(PROJECTION), { timeout: 30_000 }).toBe("globe");
    await app.pickAirport("ATL");
    await expect.poll(() => app.onMap(), { message: "the fly-in ends in Atlanta's Diorama", timeout: 60_000 }).toBe(false);
    await app.waitForDiorama();
    await expect.soft(app.pickerButton, "the header names Atlanta").toHaveAccessibleName(/^ATL, change airport$/);

    // Out past the Diorama's farthest view to the map, then on out to a globe zoom.
    const zoomOut = page.getByRole("group", { name: "Zoom" }).filter({ visible: true }).first().getByRole("button", { name: "Zoom out" });
    await expect(async () => {
      if (!(await app.onMap())) await zoomOut.click();
      expect(await app.onMap()).toBe(true);
    }).toPass({ timeout: 60_000, intervals: [500, 1_000] });
    const handed = await app.map();
    expect.soft(handed && Math.hypot(handed.centre[1] - ATL.lat, handed.centre[0] - ATL.lon) < 1, `the map takes over over Atlanta (${JSON.stringify(handed?.centre)})`).toBe(true);
    await expect(async () => {
      await zoomOut.click();
      expect((await app.map())?.zoom ?? 99).toBeLessThan(5.5);
    }).toPass({ timeout: 60_000, intervals: [700] });
    await expect.poll(() => page.evaluate(PROJECTION), { message: "zoomed out, the map is a globe again", timeout: 30_000 }).toBe("globe");
    await page.waitForTimeout(2_000);
    const hash = await app.mapHash();
    expect.soft(hash && hash.zoom < 6, `the address follows the map to the globe zoom (${page.url().split("#")[1]})`).toBe(true);
  });
});
