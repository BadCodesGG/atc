import type { Page } from "@playwright/test";
import { pressInMenu } from "../../scripts/lib/sheet.mjs";
import { poll, steady } from "../support/app";
import { cameraState, type CameraState, mapFocus, selectOnMap, setAircraftLayerVisible } from "../support/fiber";
import { CALLSIGN, flatTerrainTiles, HEX, stubFlightLookup, stubFlyingHex } from "../support/stubs";
import { expect, test } from "../support/test";

/**
 * Ported from scripts/smoke-en-route-chase.mjs (ticket #21): a flight followed on the World map, the Journey card's
 * Chase camera picked and then Map again. In Chase the terrain source and the terrain are on, the aircraft's custom
 * layer is there and draws the model where the camera looks, and the terrain's credit shows; back in Map the terrain
 * and its source are gone, and no terrain tile is ever asked for in Map. The terrain tiles are answered flat
 * (support/stubs.ts), so the run needs no network for them and counts every one the page asks for.
 *
 * Every check of the script is here, each as an expect.soft where it is one of several of a state.
 */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Two of the page's frames: what a change to the map's layers waits for before it is on screen. */
const twoFrames = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

/** The share of pixels that differ between two screenshots of the same clip, by more than 60 in RGB summed. */
async function pixelsChanged(page: Page, a: Buffer, b: Buffer): Promise<number> {
  return page.evaluate(
    async ([a, b]) => {
      const load = (b64: string) =>
        new Promise<HTMLImageElement>((res) => {
          const i = new Image();
          i.onload = () => res(i);
          i.src = `data:image/png;base64,${b64}`;
        });
      const [ia, ib] = await Promise.all([load(a), load(b)]);
      const pixels = (img: HTMLImageElement) => {
        const c = document.createElement("canvas");
        c.width = img.width;
        c.height = img.height;
        const x = c.getContext("2d")!;
        x.drawImage(img, 0, 0);
        return x.getImageData(0, 0, img.width, img.height).data;
      };
      const pa = pixels(ia);
      const pb = pixels(ib);
      let n = 0;
      for (let i = 0; i < pa.length; i += 4) if (Math.abs(pa[i] - pb[i]) + Math.abs(pa[i + 1] - pb[i + 1]) + Math.abs(pa[i + 2] - pb[i + 2]) > 60) n++;
      return n;
    },
    [a.toString("base64"), b.toString("base64")],
  );
}

const camera = (page: Page) => cameraState(page) as Promise<CameraState>;
const until = (page: Page, ok: (s: CameraState) => boolean, timeout: number, what: string) => poll(() => camera(page), (s) => !!s && ok(s), { timeout, what });

test.describe("the En-route view's Chase camera @gpu", () => {
  test("Chase brings the terrain and the aircraft's model in, Map takes them out again, and no tile is asked for in Map", async ({ app, page, consoleProblems }) => {
    const blocked: string[] = [];
    page.on("console", (m) => {
      if (/Content Security Policy/i.test(m.text())) blocked.push(m.text());
    });
    const terrainAsked = await flatTerrainTiles(page);
    await stubFlyingHex(page, { hex: HEX, callsign: CALLSIGN, latitude: 33.7, longitude: -85.4, altitudeFt: 11_000, groundSpeedKt: 420, trackDeg: 270, verticalRateFpm: 800 });
    await stubFlightLookup(page, CALLSIGN, { callsign: CALLSIGN, route: null });
    await app.open("fixture=1", { hash: "#map=7/33.6/-84.4" });
    await app.waitForMap();
    await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
    await expect(app.selectedCard).toBeVisible({ timeout: 15_000 });
    await app.follow();
    const group = app.enRouteCameras;
    await expect(group).toBeVisible({ timeout: 30_000 });

    // Let the flat map follow it a while: still no terrain.
    // Measures time: three seconds of following in Map in which no terrain may be asked for.
    await sleep(3_000);
    const inMap = await camera(page);
    expect.soft({ camera: inMap.camera, pressed: inMap.pressed, source: inMap.source, terrain: inMap.terrain, layer: inMap.layer }, "Following starts in Map, flat, with no terrain source, no terrain and no aircraft layer").toEqual({ camera: "map", pressed: "Map", source: null, terrain: false, layer: null });
    expect.soft(terrainAsked.length, "no terrain tile is asked for in Map").toBe(0);

    await group.getByRole("button", { name: "Chase", exact: true }).click();
    // Software GL draws Chase at about a frame a second: 30 draws can take longer than 30 s.
    await until(page, (s) => s.source === "raster-dem" && s.terrain && s.layer === "custom" && s.drawn > 30, 60_000, "Chase's terrain, layer and 30 frames drawn");
    // The camera eases in from the flat map's shot: once its pitch holds, it has settled behind the aircraft.
    await steady(async () => Math.round((await camera(page)).pitch), "Chase's camera to settle", { timeout: 30_000, every: 1_000 }).catch(() => {});
    const inChase = await camera(page);
    expect.soft({ camera: inChase.camera, pressed: inChase.pressed }, "Chase turns on the raster-dem terrain source and the terrain, and adds the aircraft's custom layer, which draws").toEqual({ camera: "chase", pressed: "Chase" });
    expect.soft(inChase.pitch, "Chase tilts the map behind the aircraft").toBeGreaterThan(60);
    expect.soft(inChase.pitch, "within the map's 78 degrees").toBeLessThanOrEqual(78);
    expect.soft(terrainAsked.length, "Chase loads the terrain tiles").toBeGreaterThan(0);
    // The Content-Security-Policy lets the tiles in through connect-src alone (src/lib/csp.ts): MapLibre fetches them.
    expect.soft([...new Set(terrainAsked.map((a) => a.type))], "the terrain tiles are fetched (connect-src), never loaded as images").toEqual(["fetch"]);
    expect.soft(terrainAsked.filter((a) => !a.url.startsWith("https://s3.amazonaws.com/elevation-tiles-prod/terrarium/")), "the tiles come from the Terrarium path the policy names").toEqual([]);
    expect.soft(blocked, "no Content-Security-Policy violation").toEqual([]);
    expect.soft(inChase.credit, "the terrain's credit shows in Chase").toMatch(/Terrain Tiles/);

    // The model where the camera looks: the screen round the map's focus, with the layer and without.
    const focus = await mapFocus(page);
    const clip = { x: Math.round(focus.x - 150), y: Math.round(focus.y - 100), width: 300, height: 200 };
    const shown = await page.screenshot({ clip });
    await setAircraftLayerVisible(page, false);
    await twoFrames(page);
    const hidden = await page.screenshot({ clip });
    await setAircraftLayerVisible(page, true);
    expect.soft(await pixelsChanged(page, shown, hidden), "the aircraft's model is drawn where the Chase camera looks (pixels round the centre change with the layer on and off)").toBeGreaterThan(800);

    // A theme switch restyles the map in place: the terrain, its source and the aircraft's layer come through it.
    await pressInMenu(page, "Map style", "Dark");
    await expect(app.main).toHaveAttribute("data-theme", "dark", { timeout: 10_000 });
    const drawnBefore = (await camera(page)).drawn;
    const themed = await until(page, (s) => s.source === "raster-dem" && s.terrain && s.layer === "custom" && s.drawn > drawnBefore + 5, 15_000, "Chase still drawing after the theme switch").then(
      () => true,
      () => false,
    );
    expect.soft(themed, "a theme switch in Chase keeps the terrain and the aircraft's layer, still drawing").toBe(true);

    await group.getByRole("button", { name: "Map", exact: true }).click();
    await until(page, (s) => s.camera === "map" && s.source === null && !s.terrain && s.layer === null, 10_000, "Map, flat again");
    const askedAtMap = await steady(async () => terrainAsked.length, "the terrain tiles in flight to land", { every: 500 });
    // Measures time: four seconds in Map in which no more terrain tile may be asked for.
    await sleep(4_000);
    const back = await camera(page);
    expect.soft(back.pressed, "Map takes the terrain, its source and the aircraft's layer off again").toBe("Map");
    expect.soft(terrainAsked.length, "no more terrain tiles are asked for once back in Map").toBe(askedAtMap);
    expect.soft(back.credit, "the terrain's credit goes with it").not.toMatch(/Terrain Tiles/);
    await expect.soft(page.locator("section[aria-label^='Followed flight']").first(), "the journey runs on through it all").toBeAttached();
    expect.soft(consoleProblems, "console stays clean").toEqual([]);
  });
});
