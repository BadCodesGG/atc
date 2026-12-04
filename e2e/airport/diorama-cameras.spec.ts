import type { Page } from "@playwright/test";
import { type AppPage, metresBetween, type MapHash, poll } from "../support/app";
import { anyApi, makeAircraft } from "../support/aircraft";
import { dioramaFollowId, dioramaRig, dioramaRigModeNow, journeyAndFollow, journeyShown } from "../support/fiber";
import { flatTerrainTiles } from "../support/stubs";
import { expect, test } from "../support/test";

/**
 * J8, the Diorama's cameras (Orbit, Tower, Drone, Approach), each pressed directly on the frozen fixture and each
 * again in the destination's Diorama after a followed flight arrives there (`?fixture=journey`, DAL1947 from
 * Atlanta to Charlotte). Every camera must draw the airport (not the flat fill the owner saw) and keep the
 * address's `#map=` view over the airport: the Tower runaway put it hundreds of km away.
 *
 * Approach is offered only for a flight arriving on a runway (cameras.ts modeShot): the spec finds which of the
 * fixture's movements offers it rather than naming one, and says which in its annotation.
 */

const ATL = { lat: 33.6367, lon: -84.4281 };
const CLT = { lat: 35.214, lon: -80.9431 };
/** How far from the airport the address's view may sit with a Diorama camera on, metres. */
const NEAR_M = 40_000;
/** How far from the airport the address's view may sit while the Diorama follows one of its own arrivals, metres. */
const FOLLOW_NEAR_M = 5_000;
/** The map's own tilt limit (camera.ts MAX_PITCH): the address never names a pitch past it. */
const MAP_MAX_PITCH = 78;
/** The share of the Diorama's pixels unlike its commonest colour: a flat fill is about 0. */
const DRAWN = 0.05;
const CAMERAS = ["Orbit", "Tower", "Drone", "Approach"] as const;

/** The Diorama rig's camera now (fiber.ts). */
const rigMode = (page: Page) => dioramaRigModeNow(page);

const cameraButton = (app: AppPage, name: string) => app.dioramaCameras.getByRole("button", { name, exact: true });

/** Waits until the address's `#map=` view holds still between two reads (a runaway takes several passes), and gives it. */
async function settledHash(app: AppPage, what: string): Promise<MapHash> {
  let last: MapHash | null = null;
  const settled = await poll(
    async () => {
      const before = last;
      last = await app.mapHash();
      return { before, now: last };
    },
    ({ before, now }) => !!before && !!now && Math.abs(before.lat - now.lat) < 1e-4 && Math.abs(before.lon - now.lon) < 1e-4 && before.zoom === now.zoom,
    { timeout: 60_000, every: 2_000, what: `the address's #map= view to hold still (${what})` },
  );
  return settled.now!;
}

/** Presses `camera` and judges it: pressed, the rig in it, the Diorama drawn, the address's view within NEAR_M of `at`. */
async function judgeCamera(app: AppPage, camera: string, at: { lat: number; lon: number }, where: string): Promise<void> {
  const { page } = app;
  const button = cameraButton(app, camera);
  await button.click();
  await expect.soft(button, `${where}: ${camera} is pressed`).toHaveAttribute("aria-pressed", "true", { timeout: 5_000 });
  // The ease into a mode takes 1.4 s (cameras.ts CAMERA_EASE_MS); judged once it is over.
  await poll(() => dioramaRig(page), (r) => r?.mode === camera.toLowerCase() && r.eased, { timeout: 20_000, what: `the rig eased into ${camera}` }).catch(() => {});
  expect.soft(await rigMode(page), `${where}: the Diorama's rig is in ${camera}`).toBe(camera.toLowerCase());
  const hash = await settledHash(app, `${where}, ${camera}`);
  expect.soft(metresBetween(hash, at), `${where}: ${camera} keeps #map= within ${NEAR_M / 1000} km of the airport (${page.url().split("#")[1]})`).toBeLessThan(NEAR_M);
  expect.soft(hash.pitch, `${where}: ${camera} keeps a #map= pitch the map can show (${hash.pitch})`).toBeLessThanOrEqual(85);
  const detail = await app.detail(page.getByRole("application").locator("canvas").first());
  expect.soft(detail, `${where}: ${camera} draws the airport, not a flat fill (${detail.toFixed(3)})`).toBeGreaterThan(DRAWN);
}

/** Picks, from the movements list, the first flight whose card offers Approach; its callsign and its row's id (its hex). */
async function arrivalOfferingApproach(app: AppPage): Promise<{ callsign: string; id: string | null } | null> {
  const { page } = app;
  const rows = page.locator("#movements-list li button");
  const n = Math.min(await rows.count(), 20);
  for (let i = 0; i < n; i++) {
    const callsign = ((await rows.nth(i).locator("span.truncate").first().innerText()).split(" ")[0] ?? "").trim();
    const row = rows.filter({ hasText: callsign }).first();
    const id = await row.getAttribute("data-row");
    // The list re-sorts as the card opens and closes: clicked again until its card shows.
    await expect(async () => {
      if (!(await app.selectedCard.count())) await row.click();
      await expect(app.selectedCard.locator("h2")).toHaveText(callsign, { timeout: 3_000 });
    }).toPass({ timeout: 20_000 });
    if (await cameraButton(app, "Approach").isEnabled()) return { callsign, id };
    await page.keyboard.press("Escape");
    await expect(app.selectedCard).toHaveCount(0, { timeout: 5_000 });
  }
  return null;
}

test.describe("the Diorama's cameras @gpu", () => {
  test("Orbit, Tower, Drone and Approach pressed directly at Atlanta each draw the airport, the map kept over it", async ({ app }, testInfo) => {
    test.setTimeout(300_000);
    await app.open("fixture=1");
    await app.waitForDiorama();
    const callsign = (await arrivalOfferingApproach(app))?.callsign ?? null;
    expect(callsign, "a fixture arrival offers Approach").not.toBeNull();
    testInfo.annotations.push({ type: "Approach on", description: callsign! });
    for (const camera of CAMERAS) await judgeCamera(app, camera, ATL, `ATL, ${callsign}`);
  });

  test("a flight followed in Atlanta's Diorama: Tower, Drone and Approach each show, and the follow is kept", async ({ app, page }, testInfo) => {
    test.setTimeout(300_000);
    await app.open("fixture=1");
    await app.waitForDiorama();
    const arrival = await arrivalOfferingApproach(app);
    expect(arrival, "a fixture arrival offers Approach").not.toBeNull();
    const { callsign, id: hex } = arrival!;
    expect(hex, `${callsign}'s row names its hex`).toMatch(/^[0-9a-f]{6}$/);
    testInfo.annotations.push({ type: "followed", description: `${callsign} (${hex})` });
    await app.follow();
    // Followed in a Diorama, the Diorama's camera follows the flight: no journey (that is the World map's), so no
    // progress panel ([data-journey]); the card offers Stop.
    const stop = page.getByRole("button", { name: "Stop following this flight" }).first();
    await expect(stop, `Follow follows ${callsign} in Atlanta's Diorama: the card offers Stop`).toBeVisible({ timeout: 30_000 });
    await poll(() => journeyAndFollow(page), (s) => s.follow, { timeout: 30_000, what: `the Diorama following ${callsign}` });
    expect.soft(await dioramaFollowId(page), `the Diorama's camera follows ${callsign}'s hex`).toBe(hex);
    await expect(cameraButton(app, "Approach"), "followed, the arrival still offers Approach").toBeEnabled({ timeout: 10_000 });
    const canvas = page.getByRole("application").locator("canvas").first();
    for (const camera of ["Tower", "Drone", "Approach"] as const) {
      const button = cameraButton(app, camera);
      await button.click();
      await expect.soft(button, `followed, ${camera} is pressed`).toHaveAttribute("aria-pressed", "true", { timeout: 5_000 });
      const rig = await poll(() => dioramaRig(page), (r) => r?.mode === camera.toLowerCase() && r.eased, { timeout: 20_000, what: `the rig eased into ${camera}` }).catch(() => dioramaRig(page));
      expect.soft(rig?.mode, `followed, the Diorama's rig is in ${camera}`).toBe(camera.toLowerCase());
      const detail = await app.drawn(canvas, { min: DRAWN });
      expect.soft(detail, `followed, ${camera} draws the airport, not a flat fill (${detail.toFixed(3)})`).toBeGreaterThan(DRAWN);
      // The follow is kept: the Diorama still follows, its flight the one followed, and the card offers Stop.
      expect.soft((await journeyAndFollow(page)).follow, `followed, ${camera} keeps the Diorama's follow`).toBe(true);
      await expect.soft(stop, `followed, ${camera} keeps the card's Stop`).toBeVisible();
      expect.soft((await journeyShown(page)).callsign, `followed, ${camera} keeps the card on ${callsign}`).toBe(callsign);
      expect.soft(await dioramaFollowId(page), `followed, ${camera}: the rig still tracks ${callsign}'s hex`).toBe(hex);
      // And the address's view stays over the airport, at a tilt the map can show: the Diorama's follow moves no map.
      const hash = await settledHash(app, `followed, ${camera}`);
      expect.soft(metresBetween(hash, ATL), `followed, ${camera} keeps #map= within ${FOLLOW_NEAR_M / 1000} km of ATL (${page.url().split("#")[1]})`).toBeLessThan(FOLLOW_NEAR_M);
      expect.soft(hash.pitch, `followed, ${camera} keeps a #map= pitch the map can show (${hash.pitch})`).toBeLessThanOrEqual(MAP_MAX_PITCH);
    }
  });

  // Closing the card does not clear what Drone flies round: with nothing picked the Diorama features a flight
  // (journey-card.ts selectedOf), which diorama.spec.ts's walk keeps Drone on. The selection clears for real when
  // the flight leaves the feed: a live page whose only aircraft stops being reported.
  test.describe("with the flight gone from the feed", () => {
    test.use({ cleanConsole: false });

    test("Drone gives way to Orbit when the selection clears", async ({ app, page, consoleProblems }) => {
      test.setTimeout(240_000);
      let reported = true;
      const aircraft = makeAircraft();
      await page.context().route(anyApi, (route) => route.fulfill({ status: 503, json: { error: "stubbed" } }));
      await page.route(
        (url) => url.pathname === "/api/traffic/atl",
        (route) => {
          // Taxiing east a few centimetres a second, so each answer is a new sample.
          const moved = ((Date.now() / 1000) % 600) * 1e-6;
          return route.fulfill({ json: { airport: "atl", time: Date.now() / 1000, aircraft: reported ? [{ ...aircraft, longitude: aircraft.longitude + moved, x: aircraft.x + moved * 92_700 }] : [], routes: {} } });
        },
      );
      await page.goto("/");
      const row = page.locator("#movements-list li button", { hasText: "TST123" });
      await expect(row, "the one aircraft is listed").toBeVisible({ timeout: 90_000 });
      await row.click();
      await expect(app.selectedCard.locator("h2")).toHaveText("TST123", { timeout: 10_000 });
      await cameraButton(app, "Drone").click();
      await expect(cameraButton(app, "Drone")).toHaveAttribute("aria-pressed", "true", { timeout: 5_000 });
      await poll(() => rigMode(page), (m) => m === "drone", { timeout: 15_000, what: "the rig in Drone" });

      reported = false;
      await poll(() => rigMode(page), (m) => m === "orbit", { timeout: 90_000, every: 1_000, what: "the rig back in Orbit once the flight has left the feed" }).catch(() => {});
      expect.soft(await rigMode(page), "the rig goes back to Orbit").toBe("orbit");
      await expect.soft(cameraButton(app, "Orbit"), "the switch says Orbit").toHaveAttribute("aria-pressed", "true", { timeout: 5_000 });
      expect(consoleProblems.filter((p) => !/Failed to load resource: the server responded with a status of 503/.test(p)), "no console problem but the stubs' own").toEqual([]);
    });
  });

  test("after a followed flight arrives, each camera in the destination's Diorama draws it, the map kept over it", async ({ app, page }, testInfo) => {
    test.setTimeout(20 * 60_000);
    await flatTerrainTiles(page);
    await app.open("fixture=journey&flight=DAL1947&fixtureFrom=150");
    await expect(app.selectedCard.locator("h2")).toHaveText("DAL1947", { timeout: 120_000 });
    await app.follow();
    await expect(page.locator("[data-journey]").first()).toBeAttached({ timeout: 30_000 });
    // Ridden gate to gate on the map's own camera, until Charlotte's Diorama takes the flight.
    await app.waitForMapState((s) => s.airport === "clt" && (s.stage === "destination" || s.stage === "arrived"), { timeout: 15 * 60_000, what: "the journey handed to Charlotte's Diorama" });
    await app.waitForDiorama();
    const opened = await poll(() => rigMode(page), (m) => !!m, { timeout: 15_000, what: "the destination's rig" });
    const approach = await cameraButton(app, "Approach").isEnabled();
    testInfo.annotations.push({ type: "arrival camera", description: `${opened}; Approach offered: ${approach}` });
    // Approach is offered only while the flight is still arriving: by the Handover it may have landed, so Orbit is right too
    // (as e2e/follow/en-route-journey.spec.ts, ported from smoke-en-route-journey.mjs, judges it).
    expect.soft(["approach", "orbit"], `the destination opens in Approach or Orbit (opened ${opened}, Approach offered ${approach})`).toContain(opened);
    for (const camera of CAMERAS) {
      // Charlotte's map has no tower; Approach only while the flight still arrives. Only what is offered is judged.
      if (!(await cameraButton(app, camera).isEnabled())) {
        testInfo.annotations.push({ type: "not offered at CLT", description: camera });
        continue;
      }
      await judgeCamera(app, camera, CLT, "CLT, DAL1947 arrived");
    }
  });
});
