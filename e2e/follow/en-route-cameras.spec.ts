import type { Page } from "@playwright/test";
import { press, SEARCH } from "../../scripts/lib/sheet.mjs";
import { cameraState, type CameraState, mapMiddle, selectOnMap, touchDrag, touchUp } from "../support/fiber";
import { CALLSIGN, flatTerrainTiles, HEX, stubApi, stubFlightLookup } from "../support/stubs";
import { poll, steady } from "../support/app";
import { expect, test } from "../support/test";
import { CAMERAS, expectFramed, KEY, LABEL, turn } from "./en-route-camera-framing";

/**
 * Ported from scripts/smoke-en-route-cameras.mjs (ticket #22): a flight followed on the World map, switched through
 * Chase, Cockpit, Side, Top and back to Map with the Journey card's buttons, then again with the keys 1 to 5. Each
 * camera's map bearing and pitch stand as it frames the aircraft's track (en-route-camera-framing.ts); the camera
 * picked holds across feed reads; a drag in a 3D camera turns the bearing while held, and it eases back to the framing
 * once let go, with the journey still on; a digit typed in the search box switches nothing. Every check of the
 * script is here; the framing checks run for each camera and each entry, as the script's did.
 */

const read = (page: Page) => cameraState(page) as Promise<CameraState>;

/** Side's framing for the westbound flight: bearing 0, pitch 90. */
const sideFramed = (s: CameraState, tol = 2) => Math.abs(turn(0, s.bearing)) < tol && Math.abs(s.pitch - 90) < 1.5;

/** The camera while a drag is held, once `turned` holds or after 6 s: software GL draws Side about once a second. */
const heldTurn = (page: Page, turned: (s: CameraState) => boolean): Promise<CameraState> =>
  poll(() => read(page), turned, { timeout: 6_000, every: 500, what: "the held drag to turn the camera" }).catch(() => read(page));

/** The camera's switch and pressed button, once three reads agree: a key or a press lands within a frame or two. */
const cameraAtRest = (page: Page) => steady(async () => { const s = await read(page); return { camera: s.camera, pressed: s.pressed }; }, "the camera and its pressed button to hold");

/**
 * Waits for Side's framing again, or for the camera to stop moving (unchanged for 6 s), at most 40 s: the ease back
 * runs on the map's frames, about 14 s on software GL (2.6 s on hardware).
 */
async function easedBack(page: Page): Promise<CameraState> {
  let s = await read(page);
  let moved = Date.now();
  // Measures time: "stopped" is six seconds with the bearing and pitch unchanged.
  return poll(
    async () => {
      const next = await read(page);
      if (Math.abs(turn(s.bearing, next.bearing)) > 0.01 || Math.abs(next.pitch - s.pitch) > 0.01) moved = Date.now();
      s = next;
      return next;
    },
    (next) => sideFramed(next) || Date.now() - moved >= 6_000,
    { timeout: 40_000, every: 500, what: "the camera to ease back to Side or stop" },
  ).catch(() => s);
}

test.describe("the En-route view's cameras @gpu", () => {
  test("each camera frames the track, by button and by key; holds across reads; a drag peeks and eases back; a digit in search is the reader's", async ({ app, page, consoleProblems }) => {
    test.setTimeout(420_000);
    await flatTerrainTiles(page);
    const t0 = Date.now() / 1000;
    let reads = 0;
    await stubApi(page, `/api/hex/${HEX}`, (r) => {
      reads++;
      const now = Date.now() / 1000;
      const aircraft = { id: HEX, callsign: CALLSIGN, typeCode: "A320", military: false, latitude: 33.7, longitude: -85.4 - (now - t0) * 0.0021, altitudeFt: 11000, onGround: false, groundSpeedKt: 420, trackDeg: 270, verticalRateFpm: 800 };
      return r.fulfill({ json: { hex: HEX, time: now, aircraft } });
    });
    await stubFlightLookup(page, CALLSIGN, { callsign: CALLSIGN, route: null });
    await app.open("fixture=1", { hash: "#map=7/33.6/-84.4" });
    await app.waitForMap();
    await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
    await expect(app.selectedCard).toBeVisible({ timeout: 15_000 });
    await app.follow();
    const group = app.enRouteCameras;
    await expect(group).toBeVisible({ timeout: 30_000 });
    await expect.soft(group.getByRole("button"), "the Journey card offers Map, Chase, Cockpit, Side and Top, in that order").toHaveText(["Map", "Chase", "Cockpit", "Side", "Top"], { timeout: 10_000 });

    // With the buttons.
    for (const camera of [...CAMERAS.slice(1), "map" as const]) {
      await group.getByRole("button", { name: LABEL[camera], exact: true }).click();
      await expectFramed(page, camera, "button");
    }

    // With the keys, focus on the page, not a field.
    await app.blurFocus();
    for (const camera of [...CAMERAS.slice(1), "map" as const]) {
      await page.keyboard.press(KEY[camera]);
      await expectFramed(page, camera, `key ${KEY[camera]}`);
    }

    // A digit typed in the search box is the reader's, not a shortcut.
    await page.keyboard.press("4");
    await expectFramed(page, "side", "key 4");
    await press(page, SEARCH);
    const search = page.locator("#atc-search");
    await search.click();
    await search.press("3");
    await expect(search).toHaveValue("3");
    const typed = await cameraAtRest(page);
    await search.press("Backspace");
    await search.press("Escape");
    // Search stands over the card, so its camera buttons are read once it has closed.
    await search.waitFor({ state: "detached", timeout: 5_000 }).catch(() => {});
    const after = await cameraAtRest(page);
    expect.soft({ typed: typed.camera, after: after.camera, pressed: after.pressed }, "a 3 typed in the search box leaves the camera in Side").toEqual({ typed: "side", after: "side", pressed: "Side" });
    await app.blurFocus();

    // The camera holds across feed reads.
    const readsFrom = reads;
    await poll(async () => reads, (n) => n >= readsFrom + 2, { timeout: 30_000, every: 500, what: "two feed reads" }).catch(() => reads);
    await cameraAtRest(page);
    const held = await read(page);
    expect.soft(reads - readsFrom, "two feed reads came").toBeGreaterThanOrEqual(2);
    expect.soft({ camera: held.camera, pressed: held.pressed, framed: sideFramed(held, 3) }, "Side holds across two feed reads, still framing the track").toEqual({ camera: "side", pressed: "Side", framed: true });

    // A drag peeks round the aircraft and eases back on release; it neither ends the journey nor changes the camera.
    const middle = await mapMiddle(page);
    const start = { x: middle.x - 250, y: middle.y + 120 };
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    // Right and down: the bearing turns and the camera tilts down toward the aircraft.
    for (let i = 1; i <= 10; i++) await page.mouse.move(start.x + i * 20, start.y + i * 6);
    const dragged = await heldTurn(page, (s) => Math.abs(turn(0, s.bearing)) > 40 && s.pitch < 82);
    expect.soft({ turned: Math.abs(turn(0, dragged.bearing)) > 40, tilted: dragged.pitch < 82, camera: dragged.camera }, `a mouse drag in Side turns and tilts the camera round the aircraft while held (bearing ${dragged.bearing.toFixed(1)}, pitch ${dragged.pitch.toFixed(1)})`).toEqual({ turned: true, tilted: true, camera: "side" });
    await page.mouse.up();
    const eased = await easedBack(page);
    expect.soft(sideFramed(eased), `let go, the camera eases back to Side's framing (bearing ${eased.bearing.toFixed(1)}, pitch ${eased.pitch.toFixed(1)})`).toBe(true);
    expect.soft({ camera: eased.camera, pressed: eased.pressed }, "the drag kept the camera").toEqual({ camera: "side", pressed: "Side" });
    await expect.soft(page.locator("section[aria-label^='Followed flight']").first(), "the drag kept the journey").toBeAttached();

    // A touch drag takes the same path: touch pointer events on the map's canvas (left drag, bearing up).
    await touchDrag(page, start, -20, 10);
    const touched = await heldTurn(page, (s) => turn(0, s.bearing) > 40);
    expect.soft(turn(0, touched.bearing), "a touch drag in Side turns the camera too (left drag, bearing up)").toBeGreaterThan(40);
    await touchUp(page);
    const touchEased = await easedBack(page);
    expect.soft({ framed: Math.abs(turn(0, touchEased.bearing)) < 2, camera: touchEased.camera }, `let go of the touch, the camera eases back to Side's framing (bearing ${touchEased.bearing.toFixed(1)})`).toEqual({ framed: true, camera: "side" });

    await page.keyboard.press("1");
    await expectFramed(page, "map", "key 1");
    await expect.soft(page.locator("section[aria-label^='Followed flight']").first(), "the journey runs on through it all").toBeAttached();
    expect.soft(consoleProblems, "console stays clean").toEqual([]);
  });
});
