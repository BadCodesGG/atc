import type { Page } from "@playwright/test";
import { type AppPage, poll } from "../support/app";
import { countMapRenders, loseMapContext, mapContextLost, mapRenders, mapStyle3D, restoreMapContext, selectOnMap } from "../support/fiber";
import { throttleFrames } from "../support/frames";
import { CALLSIGN, HEX, stubEnRouteFlight } from "../support/stubs";
import { expect, test } from "../support/test";

/**
 * The En-route view's fall back to Map for every 3D camera, not only Chase (CONTEXT.md, En-route view: "If WebGL
 * fails or the frame rate stays under about 20 a second, the view falls back to Map with a short notice"), and its
 * inverse on a real GPU. Chase's slow-frame and module fallbacks are in en-route-journey.spec.ts and
 * regressions/en-route-fallback.spec.ts, so here they run for Cockpit, Side and Top; nothing covered a lost WebGL
 * context, so that runs for all four. Each test follows the smokes' en-route flight (JBU1897, westbound at 11,000 ft,
 * no route) on the World map, on a fresh page: the layer's module loads once a page, on the first 3D pick.
 *
 * - The slow-frame fallback (FrameWatch: under 20 frames a second for 3 s), driven by throttleFrames(page, 8) in any
 *   lane, the page opened without `fps=hold`.
 * - The en-route layer's chunk refused (503): the module fails to load, the view goes back to Map.
 * - `webglcontextlost` on the map's canvas while riding (WEBGL_lose_context): back to Map at once with the card's
 *   notice and no uncaught error; given back (restoreContext), the map draws again, flat (no terrain, no relief,
 *   the flight's flat mark shown), as Map is.
 * - On the GPU with nothing held or throttled, each 3D camera stays 3D (@gpu-only).
 */

/** FALLBACK_NOTICE (src/lib/globe/en-route-journey.ts), as the card shows them. */
const SLOW_NOTICE = "The 3D cameras could not keep up on this device, so you are back on Map.";
const WEBGL_NOTICE = "The 3D cameras are not available on this device, so you are back on Map.";

/** Of the four 3D cameras, the ones the other specs leave out for the slow and module fallbacks (Chase is covered there). */
const NOT_CHASE = [
  { id: "cockpit", label: "Cockpit" },
  { id: "side", label: "Side" },
  { id: "top", label: "Top" },
] as const;
const ALL_3D = [{ id: "chase", label: "Chase" }, ...NOT_CHASE] as const;

/** The share of the map canvas's pixels unlike its commonest colour once it draws (live/map-first.spec.ts): an empty map is about 0. */
const DRAWN = 0.05;

/** The map's own canvas (MapLibre's). */
const mapCanvas = (page: Page) => page.getByRole("region", { name: "World map of live air traffic" }).locator("canvas.maplibregl-canvas").first();

/** The card's notice under the camera switch now, or "" with none (it is short-lived: read it in the same poll as what it explains). */
const noticeText = async (page: Page): Promise<string> => {
  const n = page.locator("[data-en-route-notice]");
  return (await n.count()) ? ((await n.first().textContent()) ?? "").trim() : "";
};

/** The En-route camera button pressed now, by its label, from the DOM. */
const pressedCamera = (app: AppPage): Promise<string | null> =>
  app.enRouteCameras
    .locator("button[aria-pressed='true']")
    .first()
    .textContent({ timeout: 2_000 })
    .then((t) => (t ?? "").trim() || null)
    .catch(() => null);

/**
 * JBU1897 picked on the World map and followed, its Journey card showing the camera switch, the journey on the map.
 * `hold: false` opens it without `fps=hold` (the slow-frame fallback); `before` runs before the page opens.
 */
async function followOnMap(app: AppPage, { hold = true, before = async () => {} }: { hold?: boolean; before?: () => Promise<void> } = {}): Promise<void> {
  const page = app.page;
  await stubEnRouteFlight(page);
  await before();
  await app.open("fixture=1", { hash: "#map=7/33.6/-84.4", hold });
  await app.waitForMap();
  await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
  await expect(app.selectedCard, "staging: the map's card shows JBU1897").toBeVisible({ timeout: 15_000 });
  await app.follow();
  await expect(app.journeyCard, "staging: Follow opens the Journey card").toBeVisible({ timeout: 30_000 });
  await expect(app.enRouteCameras, "staging: the Journey card offers the En-route cameras").toBeVisible({ timeout: 30_000 });
  await app.waitForMapState((s) => s.stage === "map" && s.camera === "map", { timeout: 30_000, what: "staging: the journey on the map, on Map" });
}

/**
 * Presses `label` on the Journey card's switch, and (unless `checked` is false) asserts the card shows it pressed. A
 * fallback that comes within a few frames (the module refused) can flip the card back to Map before such a read.
 */
async function pick(app: AppPage, label: string, { checked = true }: { checked?: boolean } = {}): Promise<void> {
  const button = app.enRouteCameras.getByRole("button", { name: label, exact: true });
  await button.click();
  if (checked) await expect(button, `${label} pressed on the Journey card`).toHaveAttribute("aria-pressed", "true");
}

/** Waits for the view to be back on Map with `notice` on the card: read in one poll, as the notice is short-lived. */
async function backOnMapWith(app: AppPage, notice: string, timeout: number, why: string) {
  return poll(
    async () => ({ pressed: await pressedCamera(app), notice: await noticeText(app.page), map: await app.map() }),
    (r) => r.pressed === "Map" && r.notice.includes(notice) && !!r.map && r.map.camera === "map",
    { timeout, every: 250, what: `the view back on Map with the card's notice (${why})` },
  );
}

test.describe("the En-route view falls back to Map, in every 3D camera @gpu", () => {
  for (const camera of NOT_CHASE) {
    test(`${camera.label}: a frame rate held at 8 a second returns the view to Map, saying it could not keep up`, async ({ app, page }) => {
      test.setTimeout(6 * 60_000);
      await followOnMap(app, { hold: false, before: () => throttleFrames(page, 8) });
      await pick(app, camera.label);
      // FrameWatch judges a whole second, then gives way after 3 s slow; software GL may take a while to draw the first 3D frame.
      const back = await backOnMapWith(app, SLOW_NOTICE, 90_000, `${camera.label}, slow frames`);
      expect.soft(back.map, `${camera.label}: back on Map, the map's camera is Map`).toMatchObject({ camera: "map", pressed: "Map" });
      await expect(app.enRouteCameras.getByRole("button", { name: camera.label, exact: true }), `${camera.label} is no longer pressed`).toHaveAttribute("aria-pressed", "false");
      const flat = await app.waitForMapState((s) => !s.terrain && s.layer === null, { timeout: 30_000, what: `${camera.label}: terrain and the aircraft's layer off` });
      expect.soft(flat.stage, `${camera.label}: the journey runs on, on the map`).toBe("map");
      await expect(app.journeyCard, `${camera.label}: the Journey card stays`).toBeVisible();
    });
  }

  test.describe("the layer's module failing", () => {
    // The refused chunk is a failed load the console reports, and the app warns that the view failed to load.
    test.use({ cleanConsole: false });

    for (const camera of NOT_CHASE) {
      test(`${camera.label}: the en-route layer's chunk refused (503) returns the view to Map, saying the 3D cameras are not available`, async ({ app, page, consoleProblems }) => {
        test.setTimeout(5 * 60_000);
        // The module is a chunk loaded on the first 3D pick: once armed, a chunk with the layer's shader in it (u_turn) is refused.
        let armed = false;
        let refused = 0;
        await followOnMap(app, {
          before: async () => {
            await page.route("**/_next/static/chunks/**", async (r) => {
              if (!armed) return r.fallback();
              const res = await r.fetch();
              const body = await res.text();
              if (body.includes("u_turn")) {
                refused++;
                return r.fulfill({ status: 503, body: "" });
              }
              return r.fulfill({ response: res, body });
            });
          },
        });
        armed = true;
        await pick(app, camera.label, { checked: false });
        const back = await backOnMapWith(app, WEBGL_NOTICE, 60_000, `${camera.label}, module refused`);
        expect(refused, `staging: the layer's chunk was asked for and refused (${camera.label})`).toBeGreaterThan(0);
        expect.soft(back.map, `${camera.label}: back on Map`).toMatchObject({ camera: "map", pressed: "Map" });
        const flat = await app.waitForMapState((s) => !s.terrain && s.layer === null, { timeout: 30_000, what: `${camera.label}: terrain off, and no aircraft layer` });
        expect.soft(flat.stage, `${camera.label}: the journey runs on, on the map`).toBe("map");
        expect.soft(consoleProblems.filter((p) => p.startsWith("pageerror:")), `${camera.label}: no uncaught error`).toEqual([]);
      });
    }
  });

  test.describe("a lost WebGL context", () => {
    // Losing the context is reported by Chrome (CONTEXT_LOST_WEBGL) and by MapLibre (custom layers it cannot restore):
    // warnings, let through here; an uncaught error or any other console error still fails.
    test.use({ cleanConsole: false });

    for (const camera of ALL_3D) {
      test(`${camera.label}: webglcontextlost while riding returns the view to Map with the card's notice, and once restored the map draws again, flat`, async ({ app, page, consoleProblems }) => {
        test.setTimeout(6 * 60_000);
        await followOnMap(app);
        await pick(app, camera.label);
        // The handler acts only while the 3D view is on: wait for the camera with terrain and its layer.
        await app.waitForMapState((s) => s.camera === camera.id && s.terrain && s.layer === "custom" && s.share > 0.99, { timeout: 90_000, what: `staging: ${camera.label} on, with terrain and the aircraft's layer` });
        const canvas = mapCanvas(page);
        await expect.poll(() => app.detail(canvas), { timeout: 60_000, intervals: [2_000], message: `staging: ${camera.label} draws a picture` }).toBeGreaterThan(DRAWN);

        expect(await loseMapContext(page), "staging: the map has a WebGL context with WEBGL_lose_context").toBe(true);
        // Lost asynchronously: the context reads lost, and the view is back on Map with the not-available notice.
        await expect.poll(() => mapContextLost(page), { timeout: 15_000, message: "the map's context is lost" }).toBe(true);
        await backOnMapWith(app, WEBGL_NOTICE, 30_000, `${camera.label}, context lost`);
        await expect(app.enRouteCameras.getByRole("button", { name: camera.label, exact: true }), `${camera.label} is no longer pressed`).toHaveAttribute("aria-pressed", "false");
        await expect(app.journeyCard, `${camera.label}: the Journey card stays while the context is lost`).toBeVisible();

        // Given back: the map renders again and draws a picture, and is the flat map (Map's), not the 3D style it lost.
        expect(await countMapRenders(page), "staging: the map is there to count its frames").toBe(true);
        const before = await mapRenders(page);
        expect(await restoreMapContext(page), "the context is given back").toBe(true);
        await expect.poll(() => mapContextLost(page), { timeout: 15_000, message: "the map's context is restored" }).toBe(false);
        await expect.poll(async () => (await mapRenders(page)) - before, { timeout: 60_000, message: "the map renders frames again after the restore" }).toBeGreaterThan(3);
        await expect.poll(() => app.detail(canvas), { timeout: 60_000, intervals: [2_000], message: "the map draws a picture again after the restore" }).toBeGreaterThan(DRAWN);
        const style = await poll(() => mapStyle3D(page), (s) => s !== null, { timeout: 30_000, what: "the map's style back after the restore" });
        expect.soft(style, `${camera.label}: restored on Map, the map is flat: no terrain, no relief, the flight's flat mark shown, the flat map's tilt limit`).toMatchObject({ terrain: false, terrainSource: false, hillshade: false, marker: "visible", maxPitch: 78 });
        const state = await app.map();
        expect.soft(state && { camera: state.camera, pressed: state.pressed, terrain: state.terrain, layer: state.layer, stage: state.stage }, `${camera.label}: after the restore the view stays on Map, the journey on the map`).toEqual({ camera: "map", pressed: "Map", terrain: false, layer: null, stage: "map" });

        expect.soft(consoleProblems.filter((p) => p.startsWith("pageerror:")), `${camera.label}: no uncaught error through the loss and the restore`).toEqual([]);
        expect.soft(consoleProblems.filter((p) => p.startsWith("error:") && !/CONTEXT_LOST_WEBGL/.test(p)), `${camera.label}: no console error but Chrome's own context-lost note`).toEqual([]);
      });
    }
  });
});

test.describe("a fast GPU keeps every 3D camera @gpu-only", () => {
  for (const camera of ALL_3D) {
    test(`${camera.label} stays 3D for 20 s with nothing held or throttled`, async ({ app, page }) => {
      test.setTimeout(4 * 60_000);
      await followOnMap(app, { hold: false });
      await pick(app, camera.label);
      // Top looks straight down: only the tilted cameras are waited on for their tilt.
      await app.waitForMapState((s) => s.camera === camera.id && s.terrain && s.layer === "custom" && (camera.id === "top" || s.pitch > 60), { timeout: 30_000, what: `${camera.label} on, with terrain and the aircraft's layer` });
      // FrameWatch's whole judgement (a 1 s window, then 3 s slow) several times over.
      await app.expectStays3D(camera.id, 20_000);
      await expect(page.getByText(SLOW_NOTICE), `${camera.label}: no could-not-keep-up notice`).toHaveCount(0);
      await expect(app.enRouteCameras.getByRole("button", { name: camera.label, exact: true })).toHaveAttribute("aria-pressed", "true");
    });
  }
});
