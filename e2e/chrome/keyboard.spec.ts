import { selectOnMap } from "../support/fiber";
import { CALLSIGN, HEX, stubEnRouteFlight } from "../support/stubs";
import { expect, test } from "../support/test";
import { GLOBE, settledView } from "./chrome";

/**
 * Keyboard shortcuts (J21): "/" opens search from anywhere outside a field; Q and E, plus and minus, and the arrows move
 * the Diorama's camera with the model focused (view-keys.ts), and the map under it follows; 1 to 5 choose a Journey's
 * En-route camera; none of them fires from inside a field. Escape and the Sheet handle's arrows are in back.spec.ts
 * and sheet.spec.ts.
 */

test.use({ viewport: { width: 1440, height: 900 } });

test("/ opens search from anywhere outside a field, and is typed when inside one", async ({ app, page }) => {
  await app.open("fixture=1", { hold: false });
  await app.waitForDiorama();
  await page.locator("body").press("/");
  const box = page.locator("#atc-search");
  await expect(box, "/ opens search, focused").toBeFocused();
  await expect(box).toHaveValue("");
  await box.press("/");
  await expect(box, "inside the field / is a character").toHaveValue("/");
});

test("the Diorama's view keys turn and zoom its camera, and the map under it follows", async ({ app, page }) => {
  await app.open("fixture=1", { hold: false });
  await app.waitForDiorama();
  const view = async () => (await page.evaluate(`(() => { const m = ${GLOBE}.map; const c = m.getCenter(); return [m.getBearing(), m.getZoom(), c.lng, c.lat]; })()`)) as [number, number, number, number];
  await page.locator("[role='application']").focus();
  await settledView(page);
  const [b0, z0] = await view();
  await page.keyboard.press("e");
  await expect.poll(async () => (await view())[0], { message: "E turns the view", timeout: 10_000 }).not.toBeCloseTo(b0, 0);
  const [b1] = await view();
  await page.keyboard.press("q");
  await expect.poll(async () => (await view())[0], { message: "Q turns it back", timeout: 10_000 }).not.toBeCloseTo(b1, 0);
  await page.keyboard.press("+");
  await expect.poll(async () => (await view())[1], { message: "+ zooms in", timeout: 10_000 }).toBeGreaterThan(z0 + 0.05);
  const [, z1] = await view();
  await page.keyboard.press("-");
  await expect.poll(async () => (await view())[1], { message: "- zooms out", timeout: 10_000 }).toBeLessThan(z1 - 0.05);
  const [b2, , lng2, lat2] = await view();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => { const [, , lng, lat] = await view(); return Math.hypot(lng - lng2, lat - lat2); }, { message: "an arrow pans the view", timeout: 10_000 }).toBeGreaterThan(1e-6);
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(async () => (await view())[0], { message: "Shift and an arrow turns it", timeout: 10_000 }).not.toBeCloseTo(b2, 0);
});

test.describe("a Journey's camera keys @gpu", () => {
  test("1 to 5 choose Map, Chase, Cockpit, Side and Top, and the card shows the one chosen", async ({ app, page }) => {
    await stubEnRouteFlight(page);
    await app.open("fixture=1", { hash: "#map=7/33.6/-84.4" });
    await app.waitForMap();
    await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
    await app.follow();
    await app.enRouteCameras.waitFor({ timeout: 30_000 });
    for (const [key, camera, label] of [["2", "chase", "Chase"], ["3", "cockpit", "Cockpit"], ["4", "side", "Side"], ["5", "top", "Top"], ["1", "map", "Map"]]) {
      await page.locator("body").press(key);
      const s = await app.waitForMapState((m) => m.camera === camera, { timeout: 30_000, what: `${key}: ${camera}` });
      expect.soft(s.pressed, `${key} presses ${label} on the card`).toBe(label);
    }
  });
});
