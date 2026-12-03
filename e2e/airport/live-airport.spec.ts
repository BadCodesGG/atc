import { metresBetween, poll } from "../support/app";
import { expect, test } from "../support/test";
import { dioramaRig } from "../support/fiber";

/**
 * The live lane's invariants at an airport (the real feed, no fixture): whatever is in the sky, Atlanta's
 * Diorama draws, each camera it offers for a flight picked there draws the airport and keeps the address's
 * view over it, and the clock follows the zone rule (owner, 2026-12-02): the airport's local time in a Diorama,
 * the reader's own on the map.
 */

const ATL = { lat: 33.6367, lon: -84.4281 };
const NEAR_M = 40_000;
const DRAWN = 0.05;

test.describe("an airport on the live feed @live", () => {
  test("its cameras draw the airport and keep the map over it; the clock is the airport's, then the reader's on the map", async ({ app, page }) => {
    test.setTimeout(240_000);
    await app.open("");
    await app.waitForDiorama(90_000);
    await expect.soft(app.clock, "the Diorama's clock is the airport's").toHaveAttribute("title", /^Local time at the airport \((E[SD]T|GMT-[45])\)$/);

    await page.locator("#movements-list li button").first().click();
    await expect(app.selectedCard).toBeVisible({ timeout: 15_000 });
    const canvas = page.getByRole("application").locator("canvas").first();
    for (const camera of ["Orbit", "Tower", "Drone", "Approach"]) {
      const button = app.dioramaCameras.getByRole("button", { name: camera, exact: true });
      if (!(await button.isEnabled())) continue;
      await button.click();
      await expect.soft(button, `${camera} is pressed`).toHaveAttribute("aria-pressed", "true", { timeout: 5_000 });
      await poll(() => dioramaRig(page), (r) => r?.mode === camera.toLowerCase() && r.eased, { timeout: 20_000, what: `the rig eased into ${camera}` }).catch(() => {});
      expect.soft(await app.drawn(canvas, { timeout: 10_000 }), `${camera} draws the airport, not a flat fill`).toBeGreaterThan(DRAWN);
      const hash = await app.mapHash();
      if (hash) expect.soft(metresBetween(hash, ATL), `${camera} keeps #map= within ${NEAR_M / 1000} km of ATL (${page.url().split("#")[1]})`).toBeLessThan(NEAR_M);
    }
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");

    const zoomOut = page.getByRole("group", { name: "Zoom" }).filter({ visible: true }).first().getByRole("button", { name: "Zoom out" });
    await expect(async () => {
      if (!(await app.onMap())) await zoomOut.click();
      expect(await app.onMap()).toBe(true);
    }).toPass({ timeout: 60_000, intervals: [500, 1_000] });
    await expect.soft(app.clock, "on the map the clock is the reader's own").toHaveAttribute("title", /^Your local time/);
  });
});
