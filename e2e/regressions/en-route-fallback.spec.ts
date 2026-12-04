import { type AppPage, poll } from "../support/app";
import { selectOnMap } from "../support/fiber";
import { throttleFrames } from "../support/frames";
import { CALLSIGN, HEX, stubEnRouteFlight } from "../support/stubs";
import { expect, test } from "../support/test";

/**
 * The En-route view's slow-frame fallback (FrameWatch: under 20 frames a second for 3 s sends a 3D camera back
 * to Map, with the card's notice), both ways. The smokes only ever met it because SwiftShader is slow; here the
 * frame rate is driven (throttleFrames), so it runs in any lane, and on the GPU a 3D camera must stay 3D.
 */

/** FALLBACK_NOTICE.slow (en-route-journey.ts), as the Journey card shows it. */
const SLOW_NOTICE = "The 3D cameras could not keep up on this device, so you are back on Map.";

/** The en-route flight (JBU1897) picked on the map and followed, Chase pressed. */
async function chaseOnMap(app: AppPage, hold: boolean): Promise<void> {
  await app.open("fixture=1", { hash: "#map=7/33.6/-84.4", hold });
  await app.waitForMap();
  await selectOnMap(app.page, HEX, { forgetRoute: CALLSIGN });
  await expect(app.selectedCard).toBeVisible({ timeout: 15_000 });
  await app.follow();
  await app.enRouteCameras.getByRole("button", { name: "Chase", exact: true }).click();
}

test.describe("the slow-frame fallback @gpu", () => {
  test("a frame rate held at 8 a second sends Chase back to Map, saying why", async ({ app, page }) => {
    await stubEnRouteFlight(page);
    await throttleFrames(page, 8);
    await chaseOnMap(app, false);
    // The card's notice is short-lived, so it is read with the map in one poll, as the view goes back.
    const notice = page.locator("[data-en-route-notice]");
    const back = await poll(
      async () => ({ map: await app.map(), notice: (await notice.count()) ? await notice.first().innerText() : "" }),
      ({ map, notice }) => !!map && map.camera === "map" && !map.terrain && notice.includes(SLOW_NOTICE),
      { timeout: 60_000, every: 250, what: "Chase to give way to Map on a low frame rate, with the card's notice" },
    );
    expect(back.map!.pressed).toBe("Map");
  });
});

test.describe("a 3D camera on the GPU @gpu-only", () => {
  test("Chase stays 3D with nothing held: the GPU keeps up", async ({ app, page }) => {
    await stubEnRouteFlight(page);
    await chaseOnMap(app, false);
    await app.waitForMapState((s) => s.camera === "chase" && s.terrain && s.pitch > 60, { timeout: 30_000, what: "Chase on, with terrain" });
    // Past FrameWatch's whole judgement (a 1 s window, then 3 s slow) several times over.
    await app.expectStays3D("chase", 15_000);
    await expect(page.getByText(SLOW_NOTICE)).toHaveCount(0);
  });
});
