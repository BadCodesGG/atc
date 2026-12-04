import { followOnMap } from "../follow/follow-on-map";
import { poll } from "../support/app";
import { GLOBE } from "../support/fiber";
import { CALLSIGN } from "../support/stubs";
import { expect, test } from "../support/test";

/**
 * The globe: at zooms below 6 on a real GPU the World map is a globe (globe-map.ts globeCapable;
 * SwiftShader always gets Mercator, so this is the gpu lane's alone). The address's `#map=` view, the share
 * link, the fly-in to an airport and the zoom-out handover back to the map must all hold at globe zooms.
 */

const ATL = { lat: 33.6367, lon: -84.4281 };
/** Below this zoom the map is a globe on a capable GPU (map-style.ts). */
const GLOBE_ZOOM = 6;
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
    // The address is written a moment after the map moves (page-address.ts): read once it carries a view.
    const hash = await poll(() => app.mapHash(), (h) => !!h, { timeout: 15_000, what: "the address's #map= view" }).catch(() => null);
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

  test("reloaded at a globe zoom, the page opens on the globe again, at the same place", async ({ app, page }) => {
    await app.open("fixture=1", { hash: "#map=4.2/41.5/-100" });
    await app.waitForMap();
    await expect.poll(() => page.evaluate(PROJECTION), { message: "before the reload, the map is a globe", timeout: 30_000 }).toBe("globe");
    const written = (await poll(() => app.mapHash(), (h) => !!h && h.zoom < 6, { timeout: 15_000, what: "the address at a globe zoom" }))!;
    expect.soft(Math.abs(written.zoom - 4.2) < 0.6 && Math.abs(written.lat - 41.5) < 1 && Math.abs(written.lon + 100) < 1, `the address holds the view opened (${page.url().split("#")[1]})`).toBe(true);

    await page.reload();
    await app.waitForMap();
    await expect.poll(() => page.evaluate(PROJECTION), { message: "after the reload, the map is a globe again", timeout: 30_000 }).toBe("globe");
    const s = await app.waitForMapState((m) => m.zoom < 6, { timeout: 30_000, what: "the reloaded map at a globe zoom" });
    expect.soft(Math.abs(s.zoom - written.zoom), `the reload keeps the zoom (${s.zoom} for ${written.zoom})`).toBeLessThan(0.3);
    expect.soft(Math.hypot(s.centre[1] - written.lat, s.centre[0] - written.lon), `the reload keeps the place (${JSON.stringify(s.centre)})`).toBeLessThan(0.5);
    expect.soft(await app.onMap(), "the reload opens on the map, not an airport's Diorama").toBe(true);
    const after = (await poll(() => app.mapHash(), (h) => !!h, { timeout: 15_000, what: "the address after the reload" }))!;
    expect.soft(after.zoom < 6 && Math.abs(after.lat - written.lat) < 0.5 && Math.abs(after.lon - written.lon) < 0.5, `the address still holds the globe view (${page.url().split("#")[1]})`).toBe(true);
  });

  // The map's own zoom, like a drag, hands the camera to the reader and ends a journey on the map (atc-app.tsx
  // mapLeading): a followed flight comes to a globe zoom by its address, a reload or a share link made at one.
  test("a followed flight's address opened at a globe zoom follows it again with its Journey card, the map brought in to it", async ({ app, page }) => {
    test.setTimeout(6 * 60_000);
    await followOnMap(app);
    await expect(app.journeyCard, "Follow starts the journey on the map").toBeVisible({ timeout: 30_000 });
    const follows = () => {
      const url = new URL(page.url());
      return { flight: url.searchParams.get("flight"), follow: url.searchParams.get("follow") };
    };
    await expect.poll(follows, { message: "the address names the followed flight in Map", timeout: 10_000 }).toEqual({ flight: CALLSIGN, follow: "map" });
    // The same address with a view at a globe zoom over the flight, opened as a reload would.
    const at = (await app.mapHash())!;
    const GLOBE_VIEW = { zoom: 4.5, lat: at.lat, lon: at.lon };
    const address = new URL(page.url());
    address.hash = `map=${GLOBE_VIEW.zoom}/${GLOBE_VIEW.lat.toFixed(4)}/${GLOBE_VIEW.lon.toFixed(4)}`;
    // Loaded afresh, as a reload or a share link would be. Neither a goto that changes only the hash (no load) nor a
    // reload after one will do: the followed map lets a hash change go by (globe-map.ts onHashChange) and writes its
    // own view back to the address, so the reload would open at the follow's zoom, never the globe's.
    await page.goto("about:blank");
    await page.goto(address.href);
    const opened = await page.evaluate(() => performance.getEntriesByType("navigation")[0]?.name ?? "");
    expect(new URL(opened).hash, "the page loads on the address at a globe zoom").toBe(address.hash);
    await app.waitForMap();
    const resumed = await app.waitForMapState((s) => s.stage === "map" && s.camera === "map", { timeout: 120_000, what: "the flight followed again in Map" }).then(
      () => true,
      () => false,
    );
    expect.soft(resumed, `the address at a globe zoom follows the flight again (${JSON.stringify(await app.map())})`).toBe(true);
    await expect.soft(app.journeyCard, "the Journey card is the followed flight's").toHaveAttribute("aria-label", new RegExp(CALLSIGN), { timeout: 60_000 });
    // The Resume follows the flight as a Follow does: the map eases in to frame it, off the globe (the follow holds
    // no view of its own, CONTEXT.md Resume), rather than leaving it a dot on the globe.
    const s = await app.waitForMapState((m) => m.zoom >= GLOBE_ZOOM, { timeout: 60_000, what: "the map in to frame the resumed flight" }).catch(() => app.map());
    expect.soft(s?.zoom ?? 0, `the Resume brings the map in from the globe to the flight (${s?.zoom} from ${GLOBE_VIEW.zoom})`).toBeGreaterThanOrEqual(GLOBE_ZOOM);
    await expect.soft.poll(() => page.evaluate(PROJECTION), { message: "framing the flight, the map is no longer a globe", timeout: 30_000 }).toBe("mercator");
    await expect.soft.poll(follows, { message: "the address still names the flight in Map", timeout: 10_000 }).toEqual({ flight: CALLSIGN, follow: "map" });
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
    const hash = await poll(() => app.mapHash(), (h) => !!h && h.zoom < 6, { timeout: 15_000, what: "the address at a globe zoom" }).catch(() => app.mapHash());
    expect.soft(hash && hash.zoom < 6, `the address follows the map to the globe zoom (${page.url().split("#")[1]})`).toBe(true);
  });
});
