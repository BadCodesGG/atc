import type { Locator, Page } from "@playwright/test";
import { type AppPage, parseMapHash, poll, steady } from "../support/app";
import { drawnLonLat, journeyShown, lookAtDrawn, rideFraming, rideSample, selectOnMap } from "../support/fiber";
import { CALLSIGN, flatTerrainTiles, HEX, stubApi, stubFlightLookup, stubEnRouteFlight } from "../support/stubs";
import { expect, test } from "../support/test";
import { type Camera, expectFramed, LABEL } from "./en-route-camera-framing";
import { stubWeather } from "./weather";

/**
 * The Resume matrix (CONTEXT.md, Resume; src/lib/follow-link.ts):
 *
 * - Each camera: a flight followed on the World map in Cockpit, Side, Top or Map, the page reloaded, is followed
 *   again in that camera with its Journey card, framed as before; the address named the flight and the camera before
 *   the reload and still does after. Chase is resume-follow.spec.ts's (a reload and a share link opened fresh).
 * - A routed flight: one whose route fits what it is doing (route-fit.ts routeFits) shows the route on its Journey
 *   card, and shows it again once resumed.
 * - Stop, then Follow again, starts in Map: a camera picked in the origin's Diorama, or en route, does not come back
 *   with the next Follow.
 * - A malformed address opens without errors, follows nothing it cannot name, and leaves the address sane.
 * - A reload in the origin's Diorama: what it does (the Resume is the World map's only).
 */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const VIEWPORT = { width: 1440, height: 900 };
/**
 * How long a resumed journey may take to show its Journey card: the card needs the journey's first fix, which the
 * shared tracker draws PLAYBACK_DELAY (12 s, src/lib/tracker.ts) behind the journey's own reads, every few seconds.
 * In Map the journey is on the map (stage "map") well before that; a 3D camera's own wait for terrain covers it.
 */
const JOURNEY_CARD_MS = 60_000;
const FIXTURE_CALLSIGN = "DAL1947";
/** Out of Atlanta, played slowly from the pushback, so the journey stays in the origin's Diorama for the whole test (journey-live.spec.ts). */
const ORIGIN_SLOW_QUERY = `fixture=journey&flight=${FIXTURE_CALLSIGN}&fixtureFrom=76&pace=0.05`;

/** ATL to DFW, its ends placed: JBU1897 climbing west 51 NM out of Atlanta is departing Atlanta and on the leg (routeFits). */
const ROUTE = {
  origin: { code: "ATL", city: "Atlanta", country: "US", latitude: 33.6367, longitude: -84.4281 },
  destination: { code: "DFW", city: "Dallas-Fort Worth", country: "US", latitude: 32.8968, longitude: -97.038 },
};

/** resume-follow.spec.ts's console rule: what support/console.ts counts, but for a resource that failed to load (a stubbed 404). */
const counted = (problems: string[]) => problems.filter((p) => !/Failed to load resource/.test(p));

/** The address's follow and flight parameters (app.open adds fps=hold, so never the whole query). */
const followParams = (page: Page) => {
  const url = new URL(page.url());
  return { flight: url.searchParams.get("flight"), follow: url.searchParams.get("follow") };
};

/**
 * Answers JBU1897's hex reads (cruising west at 11,000 ft from `at()`, climbing 800 ft a minute), its lookup (at
 * `at()`, where the map draws it, with `route`) and the terrain tiles: resume-follow.spec.ts's answerFlight, with a
 * route to give.
 */
async function answerFlight(page: Page, at: () => { latitude: number; longitude: number }, route: typeof ROUTE | null = null): Promise<void> {
  await flatTerrainTiles(page);
  const t0 = Date.now() / 1000;
  const where = () => ({ latitude: at().latitude, longitude: at().longitude - (Date.now() / 1000 - t0) * 0.0021 });
  await stubApi(page, `/api/hex/${HEX}`, (r) => {
    const now = Date.now() / 1000;
    const aircraft = { id: HEX, callsign: CALLSIGN, typeCode: "A320", military: false, ...where(), altitudeFt: 11000, onGround: false, groundSpeedKt: 420, trackDeg: 270, verticalRateFpm: 800 };
    return r.fulfill({ json: { hex: HEX, time: now, aircraft } });
  });
  await stubFlightLookup(page, CALLSIGN, () => ({ hex: HEX, callsign: CALLSIGN, registration: null, typeCode: "A320", ...at(), altitudeFt: 11000, groundSpeedKt: 420, route }));
}

/** Opens the map with JBU1897 answered (with `route`), selects it and follows it: returns the Journey card's camera switch. */
async function followOnMap(app: AppPage, route: typeof ROUTE | null = null): Promise<Locator> {
  const page = app.page;
  let at = { latitude: 33.7, longitude: -85.4 };
  await answerFlight(page, () => at, route);
  await stubWeather(page, 270);
  await app.open("fixture=1", { hash: "#map=7/33.6/-84.4" });
  await app.waitForMap();
  await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
  // The lookup a Resume makes answers with where the fixture draws the flight, known only once the map draws it.
  const drawn = await drawnLonLat(page, HEX);
  if (drawn) at = { latitude: drawn[1], longitude: drawn[0] };
  await expect(app.selectedCard).toBeVisible({ timeout: 15_000 });
  await app.follow();
  await expect(app.enRouteCameras).toBeVisible({ timeout: 30_000 });
  return app.enRouteCameras;
}

const button = (group: Locator, camera: Camera) => group.getByRole("button", { name: LABEL[camera], exact: true });

/** The journey from the flight card in Atlanta's Diorama (en-route-journey.spec.ts's start): returns the card's camera switch. */
async function followFromOrigin(page: Page): Promise<Locator> {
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

test.describe("the Resume of each camera: a reload while riding follows the flight again in that camera @gpu", () => {
  test.use({ viewport: VIEWPORT });

  for (const camera of ["cockpit", "side", "top", "map"] as const) {
    test(`${LABEL[camera]}: the address names the flight and ${LABEL[camera]}, and a reload follows it again in ${LABEL[camera]}, framed, with its Journey card`, async ({ app, page }) => {
      test.setTimeout(10 * 60_000);
      const group = await followOnMap(app);
      if (camera !== "map") await button(group, camera).click();
      await app.waitForMapState((s) => s.stage === "map" && s.camera === camera && (camera === "map" || s.terrain), { timeout: 60_000, what: `riding in ${LABEL[camera]} before the reload` });
      await expect(button(group, camera), `resume: ${LABEL[camera]} is pressed before the reload`).toHaveAttribute("aria-pressed", "true");

      // The address is written at most every ADDRESS_MS.
      await expect.poll(() => followParams(page), { message: `resume: the address names the followed flight and ${LABEL[camera]} before the reload`, timeout: 10_000 }).toEqual({ flight: CALLSIGN, follow: camera });
      const hash = parseMapHash(page.url());
      expect(!!hash && hash.pitch <= 78, `resume: the address carries the journey's flat shot (pitch at most 78) in ${LABEL[camera]} (${page.url()})`).toBe(true);

      await page.reload();
      await app.waitForMap();
      const resumed = await app
        .waitForMapState((s) => s.stage === "map" && s.camera === camera && (camera === "map" || (s.terrain && s.layer === "custom")), { timeout: 120_000, what: `the flight followed again in ${LABEL[camera]}` })
        .then(
          () => true,
          () => false,
        );
      expect.soft(resumed, `resume: a reload follows the flight again in ${LABEL[camera]} (${JSON.stringify(await app.map())})`).toBe(true);
      await expect.soft(app.journeyCard, "resume: the Journey card is the followed flight's").toHaveAttribute("aria-label", new RegExp(CALLSIGN), { timeout: JOURNEY_CARD_MS });
      await expect.soft(button(app.enRouteCameras, camera), `resume: ${LABEL[camera]} is pressed on the Journey card after the reload`).toHaveAttribute("aria-pressed", "true");
      await expectFramed(page, camera, "resume after a reload");
      await expect.soft.poll(() => followParams(page), { message: `resume: the address still names the flight and ${LABEL[camera]} after the reload`, timeout: 10_000 }).toEqual({ flight: CALLSIGN, follow: camera });
    });
  }
});

test.describe("the Resume of a routed flight @gpu", () => {
  test.use({ viewport: VIEWPORT });

  test("a flight whose route fits it shows the route on its Journey card, and shows it again once a reload has resumed it", async ({ app, page }) => {
    test.setTimeout(8 * 60_000);
    await followOnMap(app, ROUTE);
    const way = app.journeyCard.locator("[data-journey] p").first();
    // The precondition: the route fits the aircraft (routeFits), or the card would say neither end.
    await expect(way, "routed resume: before the reload the Journey card shows the route, Atlanta to Dallas-Fort Worth (the route fits the aircraft)").toHaveText(/ATL[\s\S]*DFW/, { timeout: 60_000 });
    await expect.poll(() => followParams(page), { message: "routed resume: the address names the followed flight in Map", timeout: 10_000 }).toEqual({ flight: CALLSIGN, follow: "map" });

    await page.reload();
    await app.waitForMap();
    const resumed = await app.waitForMapState((s) => s.stage === "map" && s.camera === "map", { timeout: 120_000, what: "the routed flight followed again in Map" }).then(
      () => true,
      () => false,
    );
    expect.soft(resumed, `routed resume: a reload follows the flight again (${JSON.stringify(await app.map())})`).toBe(true);
    await expect.soft(app.journeyCard, "routed resume: the Journey card is the followed flight's").toHaveAttribute("aria-label", new RegExp(CALLSIGN), { timeout: JOURNEY_CARD_MS });
    await expect.soft(app.journeyCard.locator("[data-journey] p").first(), "routed resume: after the reload the Journey card shows the route again, Atlanta to Dallas-Fort Worth").toHaveText(/ATL[\s\S]*DFW/, { timeout: 60_000 });
  });

  for (const camera of ["chase", "cockpit"] as const) {
    test(`${LABEL[camera]}: a routed flight ridden in ${LABEL[camera]} is followed again in ${LABEL[camera]} on a reload, with its route`, async ({ app, page }) => {
      test.setTimeout(10 * 60_000);
      const group = await followOnMap(app, ROUTE);
      const way = app.journeyCard.locator("[data-journey] p").first();
      await expect(way, `routed resume (${LABEL[camera]}): before the reload the Journey card shows the route, Atlanta to Dallas-Fort Worth`).toHaveText(/ATL[\s\S]*DFW/, { timeout: 60_000 });
      await button(group, camera).click();
      await app.waitForMapState((s) => s.stage === "map" && s.camera === camera && s.terrain, { timeout: 60_000, what: `riding in ${LABEL[camera]} before the reload` });
      await expect.poll(() => followParams(page), { message: `routed resume (${LABEL[camera]}): the address names the followed flight and ${LABEL[camera]}`, timeout: 10_000 }).toEqual({ flight: CALLSIGN, follow: camera });

      await page.reload();
      await app.waitForMap();
      const resumed = await app.waitForMapState((s) => s.stage === "map" && s.camera === camera && s.terrain && s.layer === "custom", { timeout: 120_000, what: `the routed flight followed again in ${LABEL[camera]}` }).then(
        () => true,
        () => false,
      );
      expect.soft(resumed, `routed resume (${LABEL[camera]}): a reload follows the flight again in ${LABEL[camera]} (${JSON.stringify(await app.map())})`).toBe(true);
      await expect.soft(button(app.enRouteCameras, camera), `routed resume (${LABEL[camera]}): ${LABEL[camera]} is pressed on the Journey card after the reload`).toHaveAttribute("aria-pressed", "true", { timeout: JOURNEY_CARD_MS });
      await expect.soft(app.journeyCard.locator("[data-journey] p").first(), `routed resume (${LABEL[camera]}): after the reload the Journey card shows the route again, Atlanta to Dallas-Fort Worth`).toHaveText(/ATL[\s\S]*DFW/, { timeout: 60_000 });
      await expect.soft.poll(() => followParams(page), { message: `routed resume (${LABEL[camera]}): the address still names the flight and ${LABEL[camera]}`, timeout: 10_000 }).toEqual({ flight: CALLSIGN, follow: camera });
    });
  }
});

test.describe("Stop, then Follow again, starts in Map @gpu", () => {
  test.use({ viewport: VIEWPORT });

  test("en route: after riding in Chase, Cockpit, Side or Top, Follow toggled off and pressed again starts in Map, flat", async ({ app, page }) => {
    test.setTimeout(15 * 60_000);
    await followOnMap(app);
    for (const camera of ["chase", "cockpit", "side", "top"] as const) {
      await button(app.enRouteCameras, camera).click();
      const on = await app.waitForMapState((s) => s.stage === "map" && s.camera === camera && s.terrain, { timeout: 60_000, what: `${LABEL[camera]} on` }).then(
        () => true,
        () => false,
      );
      expect.soft(on, `stop and follow (${LABEL[camera]}): ${LABEL[camera]} comes on before the stop`).toBe(true);

      await app.journeyCard.getByRole("button", { name: "Stop following this flight" }).click();
      await expect.soft(app.journeyCard, `stop and follow (${LABEL[camera]}): Stop ends the journey, its card gone`).toHaveCount(0, { timeout: 15_000 });
      const flat = await app.waitForMapState((s) => s.stage === null && s.camera === "map" && !s.terrain && s.layer === null, { timeout: 30_000, what: "the map flat with no journey" }).then(
        () => true,
        () => false,
      );
      expect.soft(flat, `stop and follow (${LABEL[camera]}): the stopped journey leaves the map flat, in Map (${JSON.stringify(await app.map())})`).toBe(true);
      await expect.soft.poll(() => followParams(page).follow, { message: `stop and follow (${LABEL[camera]}): the address lets go of the follow`, timeout: 10_000 }).toBeNull();

      // Follow again: from the map card, the flight selected again if the stop let it go. The map is left where the
      // 3D camera's ride ended, zoomed in where the journey's flight was, and the map draws the flight kilometres off
      // screen: it is brought into view first, as a reader would pan to it.
      if (!(await app.selectedCard.isVisible())) {
        expect(await lookAtDrawn(page, HEX, 9, [-84.4, 33.6, 7]), `stop and follow (${LABEL[camera]}): the map draws the flight, to bring it into view`).toBe(true);
        await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
      }
      await expect(app.selectedCard, `stop and follow (${LABEL[camera]}): the flight's card is up to follow it again`).toBeVisible({ timeout: 15_000 });
      await app.follow();
      await expect(app.journeyCard, `stop and follow (${LABEL[camera]}): Follow starts the journey again`).toBeVisible({ timeout: 30_000 });
      await expect.soft(button(app.enRouteCameras, "map"), `stop and follow (${LABEL[camera]}): Map is pressed on the new journey's card, not ${LABEL[camera]}`).toHaveAttribute("aria-pressed", "true");
      // The new journey on the map, and its camera, terrain and layer holding still.
      await app.waitForMapState((m) => m.stage === "map", { timeout: 15_000, what: "the new journey on the map" }).catch(() => {});
      const s = await steady(async () => {
        const m = await app.map();
        return { stage: m?.stage, camera: m?.camera, terrain: m?.terrain, layer: m?.layer };
      }, `stop and follow (${LABEL[camera]}): the new journey's camera to hold`).catch(() => app.map());
      expect.soft({ stage: s?.stage, camera: s?.camera, terrain: s?.terrain, layer: s?.layer }, `stop and follow (${LABEL[camera]}): the new journey rides in Map, flat`).toEqual({ stage: "map", camera: "map", terrain: false, layer: null });
      await expect.soft.poll(() => followParams(page), { message: `stop and follow (${LABEL[camera]}): the address names the flight in Map`, timeout: 10_000 }).toEqual({ flight: CALLSIGN, follow: "map" });
    }
  });

  test("in Atlanta's Diorama: a camera picked there, Follow toggled off and pressed again, starts in Map", async ({ app, page }) => {
    test.setTimeout(10 * 60_000);
    await app.open(ORIGIN_SLOW_QUERY);
    let group = await followFromOrigin(page);
    const card = page.locator("section[aria-label^='Selected flight']");
    for (const camera of ["chase", "cockpit", "side", "top"] as const) {
      await button(group, camera).click();
      await expect.soft(button(group, camera), `stop and follow in the Diorama (${LABEL[camera]}): ${LABEL[camera]} is pressed on the flight card`).toHaveAttribute("aria-pressed", "true", { timeout: 5_000 });
      const held = await rideFraming(page);
      expect.soft({ stage: held.stage, camera: held.camera }, `stop and follow in the Diorama (${LABEL[camera]}): picked at the origin, held there`).toEqual({ stage: "origin", camera: "map" });

      await card.getByRole("button", { name: "Stop following this flight" }).last().click();
      await expect.soft(page.locator("[data-journey]"), `stop and follow in the Diorama (${LABEL[camera]}): Stop ends the journey`).toHaveCount(0, { timeout: 15_000 });
      expect.soft((await journeyShown(page)).stage, `stop and follow in the Diorama (${LABEL[camera]}): no journey after the stop`).toBeNull();

      await card.getByRole("button", { name: "Follow this flight" }).last().click();
      await expect(page.locator("[data-journey]").first(), `stop and follow in the Diorama (${LABEL[camera]}): Follow starts the journey again`).toBeAttached({ timeout: 30_000 });
      group = card.getByRole("group", { name: "En-route camera" });
      await expect.soft(button(group, "map"), `stop and follow in the Diorama (${LABEL[camera]}): Map is pressed on the new journey's card, not ${LABEL[camera]}`).toHaveAttribute("aria-pressed", "true", { timeout: 10_000 });
      const s = await rideFraming(page);
      expect.soft({ stage: s.stage, camera: s.camera, terrain: s.terrain, layer: s.layer }, `stop and follow in the Diorama (${LABEL[camera]}): the new journey is at the origin, in Map, flat`).toEqual({ stage: "origin", camera: "map", terrain: false, layer: null });
    }
  });
});

test.describe("a malformed Resume address", () => {
  // The gone flight's lookup is a stubbed 404, which the console reports as a failed load; each test applies its own rule.
  test.use({ cleanConsole: false, viewport: VIEWPORT });

  /** No journey, no Journey card and no camera switch, the map flat in Map. */
  const followsNothing = async (app: AppPage, name: string) => {
    const s = await app.map();
    expect.soft({ stage: s?.stage ?? null, camera: s?.camera ?? null, terrain: s?.terrain ?? null }, `${name}: follows nothing, the map in Map, flat`).toEqual({ stage: null, camera: "map", terrain: false });
    await expect.soft(app.journeyCard, `${name}: no Journey card`).toHaveCount(0);
    await expect.soft(app.enRouteCameras, `${name}: no camera switch`).toHaveCount(0);
  };
  const resumeNotices = (page: Page) => page.locator("[data-notice]").filter({ hasText: "not being followed" });

  test("?flight=AB&follow=chase: AB is a name a flight may have, so it is looked up; gone from the feed, the notice says so, nothing is followed and the address lets go of both", async ({ app, page, consoleProblems }) => {
    await stubFlightLookup(page, "AB", null);
    await app.open("fixture=1&flight=AB&follow=chase", { hash: "#map=9/33.7/-85.4" });
    await app.waitForMap();
    await expect.soft(page.locator("[data-notice]").filter({ hasText: "no longer on the feed" }), "malformed (flight=AB): the notice strip says AB is no longer on the feed").toContainText("AB", { timeout: 30_000 });
    await expect.soft.poll(() => followParams(page), { message: "malformed (flight=AB): the address lets go of the flight and the follow", timeout: 10_000 }).toEqual({ flight: null, follow: null });
    await followsNothing(app, "malformed (flight=AB)");
    expect.soft(counted(consoleProblems), "malformed (flight=AB): console clean but for the stubbed 404").toEqual([]);
  });

  test("?follow=chase with no flight: nothing to follow, no notice, and the address lets go of the stray follow", async ({ app, page, consoleProblems }) => {
    await app.open("follow=chase&fixture=1", { hash: "#map=9/33.7/-85.4" });
    await app.waitForMap();
    // The Resume is read once the map can take the camera: give it the time a lookup would take.
    // Measures time: five seconds, a lookup's time, in which nothing may be followed.
    await sleep(5_000);
    await followsNothing(app, "malformed (no flight)");
    await expect.soft(resumeNotices(page), "malformed (no flight): no Resume notice (there is no flight to name)").toHaveCount(0);
    // A follow= left behind turns a later flight= into a Resume: a search pick's at another airport is then not
    // selected there (use-search.ts asksToFollow), and a reload follows it in Chase. The address should let go of it.
    await expect.soft.poll(() => followParams(page), { message: "malformed (no flight): the address lets go of the stray follow=chase", timeout: 10_000 }).toEqual({ flight: null, follow: null });
    expect.soft(consoleProblems, "malformed (no flight): console clean").toEqual([]);
  });

  test("?flight=JBU1897&follow=bogus: a camera not on offer reads as Map, so the flight is followed again in Map and the address names Map", async ({ app, page, consoleProblems }) => {
    test.setTimeout(5 * 60_000);
    await stubEnRouteFlight(page);
    await app.open(`fixture=1&flight=${CALLSIGN}&follow=bogus`, { hash: "#map=9/33.7/-85.4" });
    await app.waitForMap();
    const followed = await app.waitForMapState((s) => s.stage === "map", { timeout: 120_000, what: "the flight followed again" }).then(
      () => true,
      () => false,
    );
    const s = await app.map();
    expect.soft({ followed, camera: s?.camera, terrain: s?.terrain, layer: s?.layer }, `malformed (follow=bogus): the flight is followed again, in Map, flat (${JSON.stringify(s)})`).toEqual({ followed: true, camera: "map", terrain: false, layer: null });
    await expect.soft(app.journeyCard, "malformed (follow=bogus): the Journey card is the flight's").toHaveAttribute("aria-label", new RegExp(CALLSIGN), { timeout: JOURNEY_CARD_MS });
    await expect.soft(button(app.enRouteCameras, "map"), "malformed (follow=bogus): Map is pressed").toHaveAttribute("aria-pressed", "true");
    await expect.soft.poll(() => followParams(page), { message: "malformed (follow=bogus): the address names the flight and Map, the bogus camera gone", timeout: 10_000 }).toEqual({ flight: CALLSIGN, follow: "map" });
    expect.soft(consoleProblems, "malformed (follow=bogus): console clean").toEqual([]);
  });

  test("?flight=&follow=side: an empty flight names nothing, so nothing is followed, no notice, and the address lets go of both", async ({ app, page, consoleProblems }) => {
    await app.open("flight=&follow=side&fixture=1", { hash: "#map=9/33.7/-85.4" });
    await app.waitForMap();
    // Measures time: five seconds, a lookup's time, in which nothing may be followed.
    await sleep(5_000);
    await followsNothing(app, "malformed (empty flight)");
    await expect.soft(resumeNotices(page), "malformed (empty flight): no Resume notice (there is no flight to name)").toHaveCount(0);
    await expect.soft.poll(() => new URL(page.url()).searchParams.has("flight") || new URL(page.url()).searchParams.has("follow"), { message: "malformed (empty flight): the address lets go of the empty flight= and the stray follow=side", timeout: 10_000 }).toBe(false);
    expect.soft(consoleProblems, "malformed (empty flight): console clean").toEqual([]);
  });
});

test.describe("a reload in the origin's Diorama @gpu", () => {
  test.use({ viewport: VIEWPORT });

  /**
   * The Resume is the World map's: the address names the followed flight only while its journey is on the map
   * (atc-app.tsx, the `followedName` effect: `journey?.stage === "map"`), and the Diorama's `?flight=` is dropped once
   * that flight is selected (use-search.ts). So a reload in the origin's Diorama finds no follow to read (readFollow
   * null): the recording starts again at `fixtureFrom`, the page opens on the view the address holds (the map's
   * `#map=`, written under the Diorama's camera, which the Handover takes straight back into Atlanta's Diorama), and
   * nothing is selected or followed; the camera picked there is gone with the journey.
   */
  test("a journey still in Atlanta's Diorama, Chase picked there, is not resumed: Atlanta's Diorama again, nothing selected or followed, the address with no flight or follow", async ({ app, page, consoleProblems }) => {
    test.setTimeout(10 * 60_000);
    await app.open(ORIGIN_SLOW_QUERY);
    const group = await followFromOrigin(page);
    await button(group, "chase").click();
    await expect(button(group, "chase"), "origin reload: Chase is pressed on the flight card before the reload").toHaveAttribute("aria-pressed", "true", { timeout: 5_000 });
    const before = await rideSample(page);
    expect({ stage: before.stage, onMap: before.onMap, camera: before.camera }, "origin reload: before the reload the journey is in Atlanta's Diorama, Chase held").toEqual({ stage: "origin", onMap: false, camera: "map" });
    // The address before: the selection's flight= taken up and dropped, no follow (the journey is not on the map), the map's view under the Diorama's camera.
    await expect.poll(() => followParams(page), { message: "origin reload: before the reload the address names no flight and no follow", timeout: 30_000 }).toEqual({ flight: null, follow: null });
    await expect.poll(() => parseMapHash(page.url()) !== null, { message: "origin reload: before the reload the address holds the map's view (#map=) under the Diorama's camera", timeout: 30_000 }).toBe(true);

    await page.reload();
    // Atlanta's Diorama leads again (main without data-on-map), its movements drawn.
    await app.waitForDiorama(120_000);
    const inDiorama = await poll(() => app.onMap(), (on) => !on, { timeout: 60_000, what: "the Diorama leading" }).then(
      () => true,
      () => false,
    );
    expect.soft(inDiorama, "origin reload: the page ends in a Diorama, not on the World map").toBe(true);
    await expect.soft(app.pickerButton, "origin reload: the Diorama is Atlanta's").toHaveAccessibleName("ATL, change airport");
    // Long enough for a Resume's lookup and the Diorama's own `?flight=` wait, had either been asked.
    // Measures time: ten seconds in which neither a Resume nor the Diorama's `?flight=` wait may take the flight.
    await sleep(10_000);
    const after = await journeyShown(page);
    expect.soft({ stage: after.stage, followed: after.followed, selected: after.selected }, "origin reload: nothing is followed or selected after the reload").toEqual({ stage: null, followed: null, selected: null });
    await expect.soft(page.locator("[data-journey]"), "origin reload: no journey panel").toHaveCount(0);
    await expect.soft(app.enRouteCameras, "origin reload: no En-route camera switch (Chase is gone with the journey)").toHaveCount(0);
    await expect.soft(page.locator("[data-notice]").filter({ hasText: "not being followed" }), "origin reload: no Resume notice (none was asked for)").toHaveCount(0);
    expect.soft(followParams(page), "origin reload: the address names no flight and no follow after the reload").toEqual({ flight: null, follow: null });
    const s = await app.map();
    expect.soft({ camera: s?.camera ?? "map", terrain: s?.terrain ?? false }, "origin reload: the map under the Diorama is flat, in Map").toEqual({ camera: "map", terrain: false });
    expect.soft(consoleProblems, "origin reload: console clean").toEqual([]);
  });
});

