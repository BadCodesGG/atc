import type { Locator, Page } from "@playwright/test";
import { type AppPage, poll } from "../support/app";
import { dioramaNear, dioramaRigModeNow, type RideFraming, rideFraming, rideSample, selectOnMap } from "../support/fiber";
import { CALLSIGN, flatTerrainTiles, HEX, stubEnRouteFlight } from "../support/stubs";
import { expect, test } from "../support/test";
import { type Camera, CAMERAS, expectFramed, framing, KEY, LABEL, turn } from "./en-route-camera-framing";

/**
 * The camera matrix: every En-route camera (Map, Chase, Cockpit, Side, Top) through every phase of a Journey, by
 * every entry a run can take there.
 *
 * - Origin and takeover (`?fixture=journey`, Atlanta to Charlotte): the camera picked on the flight card while the
 *   flight is still in Atlanta's Diorama, by its key and by its button, is pressed but held there (the map under the
 *   Diorama stays flat), and takes over once the map has the flight: on, framed against the flight's own track and
 *   climb, still pressed, and named in the address.
 * - En route (the stubbed JBU1897, cruising west): the camera entered by its key straight from Map, and by its button
 *   from another 3D camera, frames the aircraft (en-route-camera-framing.ts). The transitions are the ones
 *   en-route-cameras.spec.ts does not take (it goes Chase, Cockpit, Side, Top, Map in that order).
 * - Arrival (`?fixture=journey`, slowed from 30 km short of Charlotte): ridden across on Map, the camera picked by
 *   key and by button inside Charlotte's Handover band comes on there, and the Handover into Charlotte's Diorama
 *   opens it in Approach (else Orbit) for a 3D camera, Orbit for Map, the map under it flat and the address let go.
 *
 * The resume entry lives in resume-matrix.spec.ts: en route for each camera (a reload while riding), and from the
 * origin's Diorama (what a reload there does). Takeover and arrival cannot be resumed: a reload restarts the
 * recording from `fixtureFrom`, and the journey fixture answers no lookup a Resume makes.
 *
 * On the journey fixture the track turns and the climb changes, so the framing is judged against the flight's own
 * pose read in the same evaluate (rideFraming), with the climb as enRoutePose reckons it, not the stub's defaults.
 */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const FIXTURE_CALLSIGN = "DAL1947";
/** Out of Atlanta: from the pushback, at full pace, so the flight is on the ground long enough for the picks there. */
const ORIGIN_QUERY = `fixture=journey&flight=${FIXTURE_CALLSIGN}&fixtureFrom=76`;
/** Sample 2140: 30 km short of Charlotte (regressions/cockpit-arriving.spec.ts); played slower from there, so the picks inside the band have time. */
const SLOW_FROM = 2140;
const ARRIVAL_PACE = 0.25;
const ARRIVAL_QUERY = `fixture=journey&flight=${FIXTURE_CALLSIGN}&fixtureFrom=150&paceFrom=${SLOW_FROM}&pace=${ARRIVAL_PACE}`;

/** How far off its framing a 3D camera may be on the journey fixture, degrees: the rig eases after a track that turns. */
const BEARING_TOL = 6;
const PITCH_TOL = 3;

/** The 3D camera each camera is entered from by its button en route: transitions en-route-cameras.spec.ts does not take. */
const FROM: Record<Camera, Exclude<Camera, "map">> = { map: "cockpit", chase: "top", cockpit: "top", side: "chase", top: "cockpit" };

/** Takes the focus off any field, so a digit is the page's shortcut. */
const blur = (page: Page) => page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));

/** The camera's button on `group`. */
const button = (group: Locator, camera: Camera) => group.getByRole("button", { name: LABEL[camera], exact: true });

/**
 * Whether `s` has `camera` on: a 3D camera with terrain and its layer, drawing the aircraft's model (Cockpit draws
 * none: the eye sits in the aircraft, so its layer's model frames stay 0); Map flat.
 */
const isOn = (s: RideFraming, camera: Camera) =>
  s.camera === camera && (camera === "map" ? !s.terrain && s.layer === null : s.terrain && s.layer === "custom" && (camera === "cockpit" || s.drawn > 5));

/** Polls rideFraming until `ok` holds, up to `timeout`: the last read, and whether it held. */
async function rideUntil(page: Page, ok: (s: RideFraming) => boolean, timeout: number, what: string): Promise<{ held: boolean; s: RideFraming }> {
  return poll(() => rideFraming(page), ok, { timeout, every: 500, what }).then(
    (s) => ({ held: true, s }),
    async () => ({ held: false, s: await rideFraming(page) }),
  );
}

/**
 * Follows DAL1947 from the flight card in Atlanta's Diorama (en-route-journey.spec.ts's start, its retries kept):
 * returns the card's camera switch once the journey runs, or fails the test there (everything after needs it).
 */
async function followFromOrigin(app: AppPage): Promise<Locator> {
  const page = app.page;
  const card = page.locator("section[aria-label^='Selected flight']");
  await expect(card.locator("h2").first(), "the flight card in Atlanta's Diorama is DAL1947's").toHaveText(FIXTURE_CALLSIGN, { timeout: 120_000 });
  const follow = card.getByRole("button", { name: "Follow this flight" }).last();
  let started = false;
  for (let attempt = 1; attempt <= 3 && !started; attempt++) {
    if (await follow.isVisible()) await follow.click();
    started = await page.locator("[data-journey]").first().waitFor({ state: "attached", timeout: 30_000 }).then(
      () => true,
      () => false,
    );
  }
  expect(started, "Follow starts the journey in Atlanta's Diorama").toBe(true);
  const group = card.getByRole("group", { name: "En-route camera" });
  await expect(group, "the flight card offers the En-route cameras in the origin's Diorama").toBeVisible({ timeout: 15_000 });
  return group;
}

/** In the origin's Diorama, `camera` is pressed on the card but held: the journey still there, the map under it flat. */
async function expectHeld(page: Page, group: Locator, camera: Camera, how: string): Promise<void> {
  await expect.soft(button(group, camera), `origin (${how}): ${LABEL[camera]} is pressed on the flight card`).toHaveAttribute("aria-pressed", "true", { timeout: 5_000 });
  await sleep(1_000);
  const s = await rideFraming(page);
  expect.soft({ stage: s.stage, camera: s.camera, terrain: s.terrain, layer: s.layer }, `origin (${how}): ${LABEL[camera]} is held in Atlanta's Diorama, the map under it flat (the journey still at its origin)`).toEqual({ stage: "origin", camera: "map", terrain: false, layer: null });
}

/** Picks `camera` by its key (the focus off any field) or by its button. */
async function pick(page: Page, group: Locator, camera: Camera, entry: "key" | "button"): Promise<void> {
  if (entry === "key") {
    await blur(page);
    await page.keyboard.press(KEY[camera]);
  } else {
    await button(group, camera).click();
  }
}

/**
 * On the journey fixture, `camera` is on and frames the flight against its own pose of the same moment: for a 3D
 * camera the bearing and pitch framing() gives for the fix's track and climb, the tilt limit 110; for Map, flat with
 * the tilt limit 78. Each check named with `how`.
 */
async function expectOnFixture(page: Page, group: Locator, camera: Camera, how: string): Promise<void> {
  const on = await rideUntil(page, (s) => isOn(s, camera), 90_000, `${LABEL[camera]} on`);
  expect.soft({ on: on.held, stage: on.s.stage, pressed: on.s.pressed }, `${how}: ${LABEL[camera]} is on, pressed, the journey on the map (${JSON.stringify(on.s)})`).toEqual({ on: true, stage: "map", pressed: LABEL[camera] });
  await expect.soft(button(group, camera), `${how}: ${LABEL[camera]} is pressed on the Journey card`).toHaveAttribute("aria-pressed", "true");
  if (camera === "map") {
    expect.soft(on.s.maxPitch, `${how}: Map has the flat map's tilt limit, 78`).toBe(78);
    return;
  }
  const off = (s: RideFraming) => {
    if (s.track === null || s.climbDeg === null || s.bearing === null || s.pitch === null) return { bearingOff: Infinity, pitchOff: Infinity };
    const want = framing(camera, s.track, s.climbDeg);
    return { bearingOff: Math.abs(turn(want.bearing, s.bearing)), pitchOff: Math.abs(s.pitch - want.pitch) };
  };
  const framed = await rideUntil(page, (s) => s.camera === camera && off(s).bearingOff < BEARING_TOL && off(s).pitchOff < PITCH_TOL, 90_000, `${LABEL[camera]} framing the flight's track`);
  const { bearingOff, pitchOff } = off(framed.s);
  expect.soft(
    { framed: framed.held, maxPitch: framed.s.maxPitch, camera: framed.s.camera },
    `${how}: ${LABEL[camera]} frames the flight against its own track and climb (bearing off ${bearingOff.toFixed(1)}, pitch off ${pitchOff.toFixed(1)}, track ${framed.s.track?.toFixed(1)}, climb ${framed.s.climbDeg?.toFixed(1)}), the tilt limit 110`,
  ).toEqual({ framed: true, maxPitch: 110, camera });
}

/** Follows JBU1897 on the World map (stubbed, cruising west, no route): returns the Journey card's camera switch, Map pressed. */
async function followEnRoute(app: AppPage): Promise<Locator> {
  const page = app.page;
  await stubEnRouteFlight(page);
  await app.open("fixture=1", { hash: "#map=7/33.6/-84.4" });
  await app.waitForMap();
  await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
  await expect(app.selectedCard).toBeVisible({ timeout: 15_000 });
  await app.follow();
  const group = app.enRouteCameras;
  await expect(group).toBeVisible({ timeout: 30_000 });
  await sleep(1_500);
  const s = await app.map();
  expect({ stage: s?.stage, camera: s?.camera }, "en route: the journey runs on the map, in Map").toEqual({ stage: "map", camera: "map" });
  await expect(button(group, "map"), "en route: Following starts in Map").toHaveAttribute("aria-pressed", "true");
  return group;
}

test.describe("the camera matrix, origin and takeover: picked in Atlanta's Diorama, held there, taking over on the map @gpu", () => {
  for (const camera of CAMERAS) {
    test(`${LABEL[camera]}: picked by key and by button in the origin's Diorama, held flat there, takes over once the map has the flight, framed and named in the address`, async ({ app, page }) => {
      test.setTimeout(25 * 60_000);
      await flatTerrainTiles(page);
      await app.open(ORIGIN_QUERY);
      const group = await followFromOrigin(app);
      expect((await rideFraming(page)).stage, "origin: the journey is at its origin when the picks start").toBe("origin");

      // By key: Map is entered from Chase, every other camera from Map.
      if (camera === "map") {
        await pick(page, group, "chase", "key");
        await expectHeld(page, group, "chase", `key ${KEY.chase}, before Map`);
      }
      await pick(page, group, camera, "key");
      await expectHeld(page, group, camera, `key ${KEY[camera]}`);

      // By button: from another camera's button, so the press is one that changes the pick.
      const other: Camera = camera === "map" ? "chase" : "map";
      await pick(page, group, other, "button");
      await expectHeld(page, group, other, `button ${LABEL[other]}, before ${LABEL[camera]}`);
      await pick(page, group, camera, "button");
      await expectHeld(page, group, camera, `button ${LABEL[camera]}`);

      // Takeover: once out of the Diorama the map has the flight, in the camera picked there.
      const out = await rideUntil(page, (s) => s.stage === "map", 15 * 60_000, "the journey out of Atlanta's Diorama, on the map");
      expect(out.held, `takeover: the flight leaves Atlanta's Diorama for the map (${JSON.stringify(out.s)})`).toBe(true);
      await expectOnFixture(page, app.enRouteCameras, camera, `takeover in ${LABEL[camera]}`);
      await expect.soft
        .poll(() => {
          const url = new URL(page.url());
          return { flight: url.searchParams.get("flight"), follow: url.searchParams.get("follow") };
        }, { message: `takeover: the address names the flight and ${LABEL[camera]} once the journey is on the map`, timeout: 10_000 })
        .toEqual({ flight: FIXTURE_CALLSIGN, follow: camera });
    });
  }
});

test.describe("the camera matrix, en route: by key straight from Map and by button from another 3D camera @gpu", () => {
  for (const camera of CAMERAS) {
    const from = FROM[camera];
    test(`${LABEL[camera]}: by key ${KEY[camera]} from ${camera === "map" ? "Chase" : "Map"}, and by button from ${LABEL[from]}, it frames the aircraft and the journey stays on the map`, async ({ app, page }) => {
      test.setTimeout(10 * 60_000);
      const group = await followEnRoute(app);

      // By key: a 3D camera straight from Map; Map from Chase.
      if (camera === "map") {
        await pick(page, group, "chase", "key");
        await app.waitForMapState((s) => s.camera === "chase" && s.terrain, { timeout: 60_000, what: "Chase on before key 1" });
      }
      await pick(page, group, camera, "key");
      await expectFramed(page, camera, `key ${KEY[camera]} from ${camera === "map" ? "Chase" : "Map"}`);
      expect.soft((await app.map())?.stage, `en route (key ${KEY[camera]}): the journey stays on the map`).toBe("map");

      // By button, from another 3D camera.
      await pick(page, group, from, "button");
      await app.waitForMapState((s) => s.camera === from && s.terrain, { timeout: 60_000, what: `${LABEL[from]} on before ${LABEL[camera]}'s button` });
      await pick(page, group, camera, "button");
      await expectFramed(page, camera, `button from ${LABEL[from]}`);
      const s = await app.map();
      expect.soft({ stage: s?.stage, pressed: s?.pressed }, `en route (button from ${LABEL[from]}): the journey stays on the map, ${LABEL[camera]} pressed`).toEqual({ stage: "map", pressed: LABEL[camera] });
      await expect.soft(app.journeyCard, "en route: the Journey card is the followed flight's").toHaveAttribute("aria-label", new RegExp(CALLSIGN));
    });
  }
});

test.describe("the camera matrix, arrival: picked inside Charlotte's Handover band, handed into Charlotte's Diorama @gpu", () => {
  for (const camera of CAMERAS) {
    test(`${LABEL[camera]}: ridden across on Map, picked by key and by button inside Charlotte's band, comes on there; the Handover opens Charlotte's Diorama in ${camera === "map" ? "Orbit" : "Approach (else Orbit)"}, the map flat and the address let go`, async ({ app, page }) => {
      test.setTimeout(35 * 60_000);
      await flatTerrainTiles(page);
      await app.open(ARRIVAL_QUERY);
      await followFromOrigin(app);

      // Across on Map, until Charlotte's Diorama is on show and the Journey's shot is still outside the band's inner edge (where a 3D camera is the view).
      let near = 0;
      const outsideInner = (s: RideFraming) => s.stage === "map" && s.airport === "clt" && s.shotDistance !== null && near > 0 && s.shotDistance > near * 1.2;
      const read = async () => {
        const s = await rideFraming(page);
        if (s.airport === "clt") near = (await dioramaNear(page)) ?? 0;
        return s;
      };
      const reached = await poll(read, outsideInner, { timeout: 15 * 60_000, every: 1_000, what: "the journey on the map over Charlotte, its shot outside the band's inner edge" }).then(
        () => true,
        () => false,
      );
      expect(reached, `arrival: the flight is ridden across on Map into Charlotte's band, outside its inner edge (${JSON.stringify(await rideFraming(page))}, near ${near})`).toBe(true);
      const group = app.enRouteCameras;
      await expect(button(group, "map"), "arrival: ridden across in Map").toHaveAttribute("aria-pressed", "true");

      // By key (Map from Chase).
      if (camera === "map") {
        await pick(page, group, "chase", "key");
        await rideUntil(page, (s) => isOn(s, "chase"), 90_000, "Chase on before key 1");
      }
      await pick(page, group, camera, "key");
      await expectOnFixture(page, group, camera, `arrival, key ${KEY[camera]}`);
      expect.soft(outsideInner(await read()), "arrival (key): still outside the band's inner edge as the key's camera is judged").toBe(true);

      // By button, from another camera's.
      const other: Camera = camera === "map" ? "chase" : "map";
      await pick(page, group, other, "button");
      await rideUntil(page, (s) => isOn(s, other), 90_000, `${LABEL[other]} on before ${LABEL[camera]}'s button`);
      await pick(page, group, camera, "button");
      await expectOnFixture(page, group, camera, `arrival, button ${LABEL[camera]}`);
      expect.soft(outsideInner(await read()), "arrival (button): still outside the band's inner edge as the button's camera is judged").toBe(true);

      // The Handover: Charlotte's Diorama takes the flight.
      const handed = await poll(() => rideSample(page), (s) => s.stage === "destination" || s.stage === "arrived", { timeout: 20 * 60_000, every: 1_000, what: "Charlotte's Diorama to take the flight" }).then(
        () => true,
        () => false,
      );
      expect(handed, `arrival: Charlotte's Diorama takes the flight (${JSON.stringify(await rideSample(page))})`).toBe(true);
      const mode = await poll(() => dioramaRigModeNow(page), (m) => !!m, { timeout: 10_000, what: "the Diorama rig's camera" }).catch(() => null);
      if (camera === "map") expect.soft(mode, "arrival: ridden in Map, Charlotte's Diorama takes the flight in Orbit").toBe("orbit");
      else expect.soft(mode === "approach" || mode === "orbit" ? "approach or orbit" : mode, `arrival: ridden in ${LABEL[camera]}, Charlotte's Diorama takes the flight in Approach (Orbit when it has none for it)`).toBe("approach or orbit");
      const flat = await rideUntil(page, (s) => s.camera === "map" && !s.terrain && s.layer === null, 15_000, "the map under Charlotte's Diorama flat");
      expect.soft({ flat: flat.held, airport: flat.s.airport }, "arrival: the map under Charlotte's Diorama is flat again, the En-route camera back to Map").toEqual({ flat: true, airport: "clt" });
      await expect.soft(app.enRouteCameras, "arrival: the En-route cameras are not offered once the destination's Diorama has the flight").toHaveCount(0);
      await expect.soft
        .poll(() => {
          const url = new URL(page.url());
          return { flight: url.searchParams.get("flight"), follow: url.searchParams.get("follow") };
        }, { message: "arrival: the address lets go of the followed flight and its camera once the Diorama has it", timeout: 10_000 })
        .toEqual({ flight: null, follow: null });
    });
  }
});
