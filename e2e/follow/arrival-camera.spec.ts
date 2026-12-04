import type { Page, Route } from "@playwright/test";
import { airportByCode } from "../../src/lib/airports";
import { toGeo } from "../../src/lib/geo";
import { makeAircraft } from "../support/aircraft";
import { type AppPage, poll } from "../support/app";
import { type ArrivalFrame, arrivalFrames, dioramaNear, dioramaRigModeNow, type MapState, recordArrivalFrames } from "../support/fiber";
import { flatTerrainTiles } from "../support/stubs";
import { expect, test } from "../support/test";

/**
 * The arrival end of a Journey (CONTEXT.md, En-route view): a 3D camera "holds through the Handover band's outer
 * stretch ... until the Journey's own shot reaches where the Diorama covers the map, then eases into that shot as the
 * Handover takes the flight, into the destination's Approach camera (else Orbit)".
 *
 * - The arrival hold (it replaces ticket #23's "3D camera eases flat before the Handover"): the 3D camera's share
 *   stays 1 until the Journey's shot reaches the Diorama band's inner edge (bandOf's near, the Diorama's farthest
 *   view), then eases out over SHARE_EASE_S (1.2 s); judged frame by frame (recordArrivalFrames).
 * - The camera the destination's Diorama takes the flight in (atc-app.tsx handOver, arrivalCamera): after a 3D ride
 *   Approach when it offers one for the flight, else Orbit; after a Map ride no camera is chosen, so the Diorama (a
 *   fresh Viewer, its rig on Orbit) shows the flight in Orbit even with Approach on offer.
 * - A destination whose feed lacks the flight gives no band (handoverBand's `takes`): the 3D camera holds inside the
 *   inner edge too.
 *
 * Two stagings. `?fixture=journey` (DAL1947, Atlanta to Charlotte, onto Charlotte's final with Approach on offer) is
 * played in the page, never over the network, so the cases that need Charlotte's feed changed run on the live code
 * path with every API route stubbed (as shared-tracker.spec.ts): a flight inbound to Charlotte from due west, level at
 * 3,500 ft on a track (090) no runway there lies on, so the Diorama has it as Inbound with no runway and offers no
 * Approach; and the same flight absent from Charlotte's feed.
 */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The share's ease, all the way, ms (SHARE_EASE_S, src/lib/globe/en-route-journey.ts). */
const SHARE_EASE_MS = 1_200;
/** The Handover band's outer edge for its inner edge `near` (atc-app.tsx bandOf: HANDOVER_FAR 3.2, at most 55 km, at least 1.5 times near). */
const bandFar = (near: number) => Math.max(near * 1.5, Math.min(near * 3.2, 55_000));

/** The journey fixture's flight, and where the recording slows down for the arrival (30 km short of Charlotte, regressions/cockpit-arriving.spec.ts). */
const JOURNEY_FLIGHT = "DAL1947";
const SLOW_FROM = 2140;
/** From there, a quarter of the fixture's own pace (twice real time through the Handover), so the band's inner edge is crossed over many frames. */
const ARRIVAL_PACE = 0.25;

/** How long the page may show nothing new on a ride, and the most a ride may take. */
const STALL_MS = 120_000;
const RIDE_CAP_MS = 30 * 60_000;

/** The Diorama's Camera switch as the reader sees it: the camera pressed, and whether Approach is on offer (enabled). */
interface DioramaSwitch {
  pressed: string | null;
  approachOffered: boolean;
}

const dioramaSwitch = (page: Page): Promise<DioramaSwitch | null> =>
  page.evaluate(() => {
    const groups = [...document.querySelectorAll<HTMLElement>("[role='group'][aria-label='Camera']")];
    const g = groups.find((e) => e.offsetParent) ?? groups[0];
    if (!g) return null;
    const buttons = [...g.querySelectorAll<HTMLButtonElement>("button")];
    const label = (b: Element | undefined) => (b?.textContent ?? "").trim();
    return { pressed: label(buttons.find((b) => b.getAttribute("aria-pressed") === "true")) || null, approachOffered: buttons.some((b) => label(b) === "Approach" && !b.disabled) };
  });

/** What the destination showed as it took the flight: its switch and its rig's camera, read together. */
interface Arrival {
  switch: DioramaSwitch | null;
  mode: string | null;
}

/**
 * The destination's switch and rig once it has taken `callsign`: its flight card shows the flight, then the switch is
 * read until the camera it shows pressed is the rig's (the card renders after the Handover's frame, so an earlier read
 * can be the switch from before it). With no agreement in 20 s, the last read, for the assertion to report.
 */
async function arrivalShown(app: AppPage, callsign: string): Promise<Arrival> {
  const page = app.page;
  await expect(app.selectedCard.locator("h2"), `the destination's flight card shows ${callsign}`).toHaveText(callsign, { timeout: 30_000 });
  const read = async (): Promise<Arrival> => ({ switch: await dioramaSwitch(page), mode: await dioramaRigModeNow(page) });
  return poll(read, (a) => !!a.switch?.pressed && !!a.mode && a.switch.pressed.toLowerCase() === a.mode, { timeout: 20_000, every: 200, what: "the destination's Camera switch showing its rig's camera" }).catch(read);
}

/**
 * Rides the followed flight until the destination's Diorama has it (stage destination or arrived): the map's state
 * every 300 ms and Charlotte's band's inner edge (`near`) once its Diorama is on show. Throws on a stall or the cap,
 * saying where it stood.
 */
async function rideIn(app: AppPage): Promise<{ samples: MapState[]; near: number }> {
  const samples: MapState[] = [];
  let near = 0;
  const begun = Date.now();
  let moved = Date.now();
  let seen = "";
  for (;;) {
    const s = await app.map();
    if (s) {
      samples.push(s);
      if (s.airport === "clt") near = (await dioramaNear(app.page)) ?? near;
      if (s.stage === "destination" || s.stage === "arrived") return { samples, near };
      const sig = `${s.stage}|${s.airport}|${Math.round(s.shotDistance ?? 0)}|${s.centre.map((c) => c.toFixed(4)).join(",")}`;
      if (sig !== seen) {
        seen = sig;
        moved = Date.now();
      }
    }
    if (Date.now() - moved > STALL_MS) throw new Error(`the ride stalled: nothing new for ${STALL_MS / 1000} s at ${JSON.stringify(s)}`);
    if (Date.now() - begun > RIDE_CAP_MS) throw new Error(`the ride was still going after ${RIDE_CAP_MS / 60_000} minutes at ${JSON.stringify(s)}`);
    // Measures time: the ride is sampled every 300 ms, and a stall is time with nothing new.
    await sleep(300);
  }
}

/** Follows the journey fixture's flight in Atlanta's Diorama (the journey starts there, stage origin). */
async function followJourneyFixture(app: AppPage, query: string): Promise<void> {
  await flatTerrainTiles(app.page);
  await app.open(query);
  await expect(app.selectedCard.locator("h2"), `staging: Atlanta's Diorama selects ${JOURNEY_FLIGHT}`).toHaveText(JOURNEY_FLIGHT, { timeout: 120_000 });
  await app.follow();
  await expect(app.page.locator("[data-journey]").first(), "staging: Follow starts the journey").toBeAttached({ timeout: 30_000 });
}

/**
 * Judges the arrival hold over the frames drawn at Charlotte: from the first with the whole of the 3D camera (share
 * 1), the share holds 1 while the Journey's shot is beyond the band's inner edge `near` (some of them inside the band's
 * outer stretch), drops first on a frame with the shot at the edge, then falls no faster than its even pace and reaches
 * 0 SHARE_EASE_MS after the last whole frame, no sooner and no later than one frame past it. The Handover sets a frame's
 * share from the shot the frame before it placed (handOver reads journeyView before drive), so the last whole frame is
 * the one whose shot is at the edge, and only the frames before it must stand outside; the 3% slack round `near` covers
 * the shot's reading in the render event against the Handover's.
 */
function judgeEdge(all: ArrivalFrame[], near: number) {
  const over = all.filter((f) => f.at !== null && f.airport === "clt");
  const full = over.findIndex((f) => f.stage === "map" && f.camera !== "map" && f.share >= 0.999);
  const k = full < 0 ? -1 : over.findIndex((f, i) => i > full && f.share < 0.999);
  const z = k < 0 ? -1 : over.findIndex((f, i) => i >= k && f.share <= 0.001);
  const held = full < 0 || k < 0 ? [] : over.slice(full, k);
  const easing = k < 1 || z < 0 ? [] : over.slice(k - 1, z + 1);
  const pairs = easing.slice(1).map((f, i) => ({ from: easing[i], to: f, paced: easing[i].share - f.share <= (f.at! - easing[i].at!) / SHARE_EASE_MS + 0.02, falls: f.share <= easing[i].share + 1e-6 }));
  const easeMs = z > 0 && k > 0 ? over[z].at! - over[k - 1].at! : null;
  const beforeLastMs = z > 0 && k > 0 ? over[z - 1].at! - over[k - 1].at! : null;
  return {
    sawWhole: full >= 0,
    sawDrop: k > 0,
    sawZero: z > 0,
    heldInOuterStretch: held.some((f) => f.distance > near * 1.05 && f.distance < bandFar(near)),
    heldOnlyOutsideEdge: held.slice(0, -1).every((f) => f.distance > near * 0.97),
    dropAtEdge: k > 0 && over[k - 1].distance <= near * 1.03,
    paced: pairs.every((p) => p.paced),
    falls: pairs.every((p) => p.falls),
    easeNotSooner: easeMs !== null && easeMs >= SHARE_EASE_MS - 20,
    easeNotLater: beforeLastMs !== null && beforeLastMs < SHARE_EASE_MS + 20,
    near: Math.round(near),
    easeMs,
    beforeLastMs,
    lastHeld: held.at(-1) ?? null,
    firstDrop: k > 0 ? over[k] : null,
    worstPair: pairs.find((p) => !p.paced || !p.falls) ?? null,
    frames: over.length,
  };
}

test.describe("the arrival: the 3D camera gives way at the Diorama's inner edge, and the destination's camera @gpu", () => {
  test("Chase ridden into Charlotte holds at share 1 to the band's inner edge, eases out over 1.2 s, and Charlotte takes the flight in Approach", async ({ app, page, consoleProblems }) => {
    test.setTimeout(RIDE_CAP_MS + 10 * 60_000);
    await followJourneyFixture(app, `fixture=journey&flight=${JOURNEY_FLIGHT}&fixtureFrom=150&paceFrom=${SLOW_FROM}&pace=${ARRIVAL_PACE}`);
    // Chase picked on the flight card while the flight is still in Atlanta's Diorama: held there, it takes over on the map.
    const chase = app.enRouteCameras.getByRole("button", { name: "Chase", exact: true });
    await chase.click();
    await expect(chase, "staging: Chase pressed on the flight card").toHaveAttribute("aria-pressed", "true");
    expect(await recordArrivalFrames(page), "staging: the journey is there to record its frames").toBe(true);

    const { samples, near } = await rideIn(app);
    const arrival = await arrivalShown(app, JOURNEY_FLIGHT);
    const atClt = samples.filter((s) => s.airport === "clt" && s.stage === "map");
    expect(near, "staging: Charlotte's Diorama was on show, its band's inner edge read").toBeGreaterThan(0);
    expect(atClt.some((s) => s.camera === "chase" && s.terrain), "staging: the flight was ridden in Chase, with terrain, over Charlotte").toBe(true);

    // The arrival hold: share 1 to the inner edge, then out over 1.2 s.
    const edge = judgeEdge(await arrivalFrames(page), near);
    expect.soft(edge, "the arrival hold: the 3D camera's share stays 1 until the Journey's shot reaches the band's inner edge, then eases out over 1.2 s").toMatchObject({
      sawWhole: true,
      sawDrop: true,
      sawZero: true,
      heldInOuterStretch: true,
      heldOnlyOutsideEdge: true,
      dropAtEdge: true,
      paced: true,
      falls: true,
      easeNotSooner: true,
      easeNotLater: true,
    });

    // Charlotte has Approach for this flight (it is on final): a 3D ride takes the flight in it.
    expect(arrival.switch?.approachOffered, `staging: Charlotte's Diorama offers Approach for ${JOURNEY_FLIGHT} as it takes the flight (${JSON.stringify(arrival)})`).toBe(true);
    expect.soft(arrival, "after a 3D ride the destination's Diorama takes the flight in its Approach camera").toEqual({ switch: { pressed: "Approach", approachOffered: true }, mode: "approach" });
    const flat = await app.map();
    expect.soft(flat && { camera: flat.camera, terrain: flat.terrain, layer: flat.layer }, "the map under Charlotte's Diorama is flat again, the En-route camera back to Map").toEqual({ camera: "map", terrain: false, layer: null });
    expect.soft(consoleProblems, "console clean").toEqual([]);
  });

  test("ridden on Map into Charlotte, the flight is taken in Orbit, though Approach is on offer", async ({ app, consoleProblems }) => {
    test.setTimeout(RIDE_CAP_MS + 10 * 60_000);
    await followJourneyFixture(app, `fixture=journey&flight=${JOURNEY_FLIGHT}&fixtureFrom=150`);
    await expect(app.enRouteCameras.getByRole("button", { name: "Map", exact: true }), "staging: Map is the camera picked").toHaveAttribute("aria-pressed", "true");
    const { samples } = await rideIn(app);
    const arrival = await arrivalShown(app, JOURNEY_FLIGHT);
    const onMap = samples.filter((s) => s.stage === "map");
    expect(onMap.length, "staging: the flight was ridden across the map").toBeGreaterThan(0);
    expect(onMap.filter((s) => s.camera !== "map" || s.terrain), "staging: on Map all the way, never a 3D camera").toEqual([]);
    // Approach is on offer, so Orbit is the Map ride's own rule (handOver chooses a camera only after a 3D ride), not for want of Approach.
    expect(arrival.switch?.approachOffered, `staging: Charlotte's Diorama offers Approach for ${JOURNEY_FLIGHT} (${JSON.stringify(arrival)})`).toBe(true);
    expect.soft(arrival, "after a Map ride the destination's Diorama shows the flight in Orbit").toEqual({ switch: { pressed: "Orbit", approachOffered: true }, mode: "orbit" });
    expect.soft(consoleProblems, "console clean").toEqual([]);
  });
});

/** Charlotte, and the stubbed flight inbound to it. */
const CLT = airportByCode("clt")!;
const STUB_HEX = "a0c2d4";
const STUB_CALLSIGN = "DAL2264";
/** Due west of the field, inbound on 090 (no runway at Charlotte lies within 25 degrees of it), level at 3,500 ft, 100 m/s. */
const STUB_TRACK = 90;
const STUB_FT = 3_500;
const STUB_MS = 100;
const STUB_FROM_M = 40_000;
const place = (code: string, city: string, latitude: number, longitude: number) => ({ code, city, country: "US", latitude, longitude });
const STUB_ROUTE = { origin: place("ATL", "Atlanta", 33.6407, -84.4277), destination: place("CLT", "Charlotte", CLT.latitude, CLT.longitude) };

/**
 * Every API route the live page reads, stubbed on the wall's clock (no fixture): the flight flies from STUB_FROM_M due
 * west of Charlotte toward it; its own reads, the map's region reads and the lookup (with its route, Atlanta to
 * Charlotte) have it; Charlotte's feed lists it only when `inCharlotteFeed`. Anything else under /api/ is a 404.
 * Returns how many answers Charlotte's feed gave.
 */
async function stubInboundToCharlotte(page: Page, { inCharlotteFeed }: { inCharlotteFeed: boolean }): Promise<() => number> {
  await flatTerrainTiles(page);
  const t0 = Date.now() / 1000;
  const at = (t: number) => {
    const x = -STUB_FROM_M + STUB_MS * (t - t0);
    const [latitude, longitude] = toGeo(CLT, x, 0);
    return { x, y: 0, latitude, longitude };
  };
  const kt = Math.round((STUB_MS * 3600) / 1852);
  const aircraft = (t: number, age: number) => {
    const p = at(t - age);
    return { id: STUB_HEX, callsign: STUB_CALLSIGN, typeCode: "A321", military: false, latitude: p.latitude, longitude: p.longitude, altitudeFt: STUB_FT, onGround: false, groundSpeedKt: kt, trackDeg: STUB_TRACK, verticalRateFpm: 0 };
  };
  const under = (prefix: string) => (u: URL) => u.pathname.startsWith(prefix);
  const json = (r: Route, body: unknown) => r.fulfill({ json: body });
  // Registered first, so it answers last: whatever the stubs below do not.
  await page.route(under("/api/"), (r) => r.fulfill({ status: 404, json: { error: "not stubbed" } }));
  let charlotte = 0;
  await page.route(under("/api/traffic/"), (r) => {
    const code = new URL(r.request().url()).pathname.split("/").pop() ?? "";
    const t = Date.now() / 1000;
    if (code !== "clt") return json(r, { airport: code, time: t, aircraft: [], routes: {} });
    charlotte++;
    const p = at(t - 0.5);
    const listed = inCharlotteFeed ? [makeAircraft({ ...aircraft(t, 0.5), registration: "N264DL", x: p.x, y: p.y, positionAge: 0.5, squawk: "1200" })] : [];
    return json(r, { airport: "clt", time: t, aircraft: listed, routes: inCharlotteFeed ? { [STUB_CALLSIGN]: STUB_ROUTE } : {} });
  });
  await page.route((u) => u.pathname === "/api/region", (r) => {
    const q = new URL(r.request().url()).searchParams;
    const t = Date.now() / 1000;
    return json(r, { cell: { latitude: Number(q.get("lat")), longitude: Number(q.get("lon")) }, time: t, aircraft: [{ ...aircraft(t, 1), positionAgeS: 1 }] });
  });
  await page.route(under(`/api/hex/${STUB_HEX}`), (r) => {
    const t = Date.now() / 1000;
    return json(r, { hex: STUB_HEX, time: t, aircraft: aircraft(t, 1) });
  });
  await page.route(under(`/api/flight/${STUB_CALLSIGN}`), (r) => {
    const a = aircraft(Date.now() / 1000, 0);
    return json(r, { hex: STUB_HEX, callsign: STUB_CALLSIGN, registration: "N264DL", typeCode: "A321", latitude: a.latitude, longitude: a.longitude, altitudeFt: a.altitudeFt, groundSpeedKt: a.groundSpeedKt, route: STUB_ROUTE });
  });
  await page.route(under("/api/counts"), (r) => json(r, { counts: {} }));
  await page.route(under("/api/weather/"), (r) => json(r, { station: "KCLT", raw: "", wind: { directionDeg: 360, speedKt: 8, gustKt: null, variable: false, range: null } }));
  await page.route(under("/api/squawk/"), (r) => json(r, { aircraft: [] }));
  return () => charlotte;
}

/** Resumes the stubbed flight in Chase from the address, and asserts the journey on the map, bound for Charlotte, in Chase with terrain. */
async function resumeInChase(app: AppPage): Promise<void> {
  await app.open(`flight=${STUB_CALLSIGN}&follow=chase`, { hash: "#map=9/35.21/-81.3" });
  await app.waitForMap();
  await app.waitForMapState((s) => s.stage === "map" && s.camera === "chase" && s.terrain, { timeout: 180_000, what: `staging: the page resumes ${STUB_CALLSIGN} on the map in Chase, with terrain` });
  await expect(app.journeyCard, `staging: the Journey card follows ${STUB_CALLSIGN}`).toHaveAttribute("aria-label", new RegExp(STUB_CALLSIGN));
  await expect(app.page.locator("[data-journey]").first(), "staging: the journey is bound for Charlotte").toContainText("CLT", { timeout: 30_000 });
}

test.describe("the arrival into a destination's feed, staged on the live code path @gpu", () => {
  // Every API route is stubbed; the ones the page asks that need no answer here (status, photo) are 404s, which
  // Chrome logs as failed loads. Uncaught errors are still checked.
  test.use({ cleanConsole: false });

  test("a destination with no Approach for the flight takes it in Orbit after a 3D ride", async ({ app, page, consoleProblems }) => {
    test.setTimeout(15 * 60_000);
    const answered = await stubInboundToCharlotte(page, { inCharlotteFeed: true });
    await resumeInChase(app);
    expect(await recordArrivalFrames(page), "staging: the journey is there to record its frames").toBe(true);
    const { samples, near } = await rideIn(app);
    const arrival = await arrivalShown(app, STUB_CALLSIGN);
    expect(answered(), "staging: Charlotte's feed was read, and listed the flight").toBeGreaterThan(0);
    expect(near, "staging: Charlotte's Diorama was on show").toBeGreaterThan(0);
    expect(samples.some((s) => s.airport === "clt" && s.stage === "map" && s.camera === "chase" && s.terrain), "staging: ridden in Chase, with terrain, over Charlotte").toBe(true);
    expect(arrival.switch?.approachOffered, `staging: Charlotte offers no Approach for ${STUB_CALLSIGN}, inbound on 090 with no runway (${JSON.stringify(arrival)})`).toBe(false);
    expect.soft(arrival, "after a 3D ride, a destination with no Approach for the flight takes it in Orbit").toEqual({ switch: { pressed: "Orbit", approachOffered: false }, mode: "orbit" });
    // The same edge rule holds here: the share gave way only at the inner edge.
    const edge = judgeEdge(await arrivalFrames(page), near);
    expect.soft(edge, "the 3D camera held to the band's inner edge, then eased out over 1.2 s").toMatchObject({ sawWhole: true, sawDrop: true, sawZero: true, heldOnlyOutsideEdge: true, dropAtEdge: true, paced: true, falls: true, easeNotSooner: true, easeNotLater: true });
    expect.soft(consoleProblems.filter((p) => p.startsWith("pageerror:")), "no uncaught error").toEqual([]);
  });

  test("a destination whose feed lacks the flight gives no band: the 3D camera holds inside the inner edge", async ({ app, page, consoleProblems }) => {
    test.setTimeout(15 * 60_000);
    const answered = await stubInboundToCharlotte(page, { inCharlotteFeed: false });
    await resumeInChase(app);
    expect(await recordArrivalFrames(page), "staging: the journey is there to record its frames").toBe(true);
    // Ridden on until the Journey's shot is well inside Charlotte's inner edge, where a band would have flattened it.
    let near = 0;
    const inside = await poll(
      async () => {
        const s = await app.map();
        if (s?.airport === "clt") near = (await dioramaNear(page)) ?? near;
        return s;
      },
      (s) => !!s && s.airport === "clt" && near > 0 && s.shotDistance !== null && s.shotDistance < near * 0.85,
      { timeout: 10 * 60_000, every: 500, what: "the Journey's shot inside Charlotte's inner edge, Charlotte's Diorama on show" },
    );
    expect(answered(), "staging: Charlotte's feed was read (and listed no aircraft)").toBeGreaterThan(0);
    expect(inside?.stage,"staging: Charlotte never took the flight (its feed lacks it), so the journey is still on the map").toBe("map");
    // A few seconds more inside the edge: the view stays all 3D.
    const later: MapState[] = [];
    for (let i = 0; i < 10; i++) {
      // Measures time: ten samples 500 ms apart, inside the edge.
      await sleep(500);
      const s = await app.map();
      if (s && s.shotDistance !== null && s.shotDistance < near) later.push(s);
    }
    expect(later.length, "staging: samples read with the shot inside the inner edge").toBeGreaterThan(3);
    expect.soft(later.filter((s) => s.share < 0.999 || !s.terrain || s.camera !== "chase" || s.stage !== "map"), "inside the inner edge, with no band, Chase keeps the whole view (share 1, terrain) and the journey stays on the map").toEqual([]);
    // Frame by frame: from the first whole frame over Charlotte, the share never left 1.
    const frames = (await arrivalFrames(page)).filter((f) => f.at !== null && f.airport === "clt" && f.stage === "map");
    const full = frames.findIndex((f) => f.share >= 0.999);
    const dips = full < 0 ? [] : frames.slice(full).filter((f) => f.share < 0.999);
    expect.soft({ sawWhole: full >= 0, sawInsideEdge: frames.some((f) => f.distance < near), dips: dips.length, firstDip: dips[0] ?? null }, "no frame over Charlotte eased out of Chase").toMatchObject({ sawWhole: true, sawInsideEdge: true, dips: 0 });
    expect.soft(consoleProblems.filter((p) => p.startsWith("pageerror:")), "no uncaught error").toEqual([]);
  });
});
