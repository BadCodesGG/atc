import type { Locator, Page } from "@playwright/test";
import { freeStripOf } from "../../scripts/lib/sheet.mjs";
import { judgeFrames, SHARE_EASE_S, TILT_STEP_DEG, tiltStep } from "../../scripts/lib/tilt-step.mjs";
import { type AppPage, poll, settled, steady, textNow } from "../support/app";
import {
  aircraftDrawnAt,
  aircraftDrawnAtFrames,
  dioramaRigModeNow,
  enRouteRaw,
  type EnRouteRaw,
  mapAir,
  mapFramingPoint,
  recordShareFrames,
  type ShareFrame,
  type RideSample,
  rideSample,
  selectOnMap,
  shareFrames,
} from "../support/fiber";
import { throttleFrames } from "../support/frames";
import { CALLSIGN, flatTerrainTiles, HEX, stubApi, stubFlightLookup } from "../support/stubs";
import { expect, test } from "../support/test";
import { type Camera, expectFramed } from "./en-route-camera-framing";

/**
 * Ported from scripts/smoke-en-route-journey.mjs (ticket #23), the En-route view joining the Journey:
 *
 * - Gate to gate on `?fixture=journey` (the recorded Atlanta to Charlotte flight): Chase picked on the flight card
 *   while the flight is still in Atlanta's Diorama is held there, and takes over once the map has the flight; it
 *   holds across the way, eases into the journey's own shot as the Handover takes the flight (the tilt never steps),
 *   and the Handover into Charlotte's Diorama opens in its Approach camera (or Orbit when it has none for the flight).
 * - At phone (375x812 and 320x700) and tablet (768x1024) sizes the Journey card's switch shows, uncovered, on one
 *   row; Chase, Side and Top each frame the aircraft in the strip of map the Sheet leaves, the whole model in it; a
 *   3D camera has the hillshade and a sky, Map neither; back on Map the map never goes blank.
 * - At a cruise altitude (FL390, track 020) the same framing on the small screens, and Chase on the framing point on
 *   the wide screen.
 * - The fallback: the en-route layer's module failing to load, and a frame rate that stays low, each return the view
 *   to Map with the card's short notice.
 *
 * Every check of the script is here, each named as the script named it; the checks of one state are expect.soft.
 * The script's per-page clean-console checks (errors and uncaught errors) are the consoleProblems rule, which counts
 * warnings too (scripts/lib/console.mjs lets two of Chrome's own GL driver messages through). Beyond the script, each
 * 3D camera on the small screens and at cruise is also held to the shared framing check (en-route-camera-framing.ts).
 */


/** How long the page may show nothing new before the gate-to-gate run gives up on it, and the most it may take in all. */
const STALL_MS = 120_000;
const CAP_MS = 30 * 60_000;
/** What the first 3D frame of the ease in may hold above the ease's pace for the time since the last flat frame: a small tolerance over the exact bound. */
const FIRST_SHARE_SLACK = 0.05;

/** The index of the first recorded frame with any share of the 3D view, or -1. */
const firstRise = (frames: ShareFrame[]): number => frames.findIndex((f) => f.share > 0);

/** The ease in's first 3D frame (after its last flat one): its share, the time since the flat frame, and the most share the ease allows for it. */
function firstOfEase(easeIn: ShareFrame[]): { share: number; gapMs: number; allowed: number } | null {
  if (easeIn.length < 2) return null;
  const gapMs = easeIn[1].at - easeIn[0].at;
  return { share: easeIn[1].share, gapMs: Math.round(gapMs), allowed: Math.min(1, gapMs / 1000 / SHARE_EASE_S + FIRST_SHARE_SLACK) };
}

/** How the drawn aircraft is judged still (settledAt): moved under SETTLE_PX between two reads at least SETTLE_MS and SETTLE_FRAMES drawn frames apart, waited for up to SETTLE_CAP_MS. */
const SETTLE_PX = 0.5;
const SETTLE_MS = 1_500;
const SETTLE_FRAMES = 2;
const SETTLE_CAP_MS = 150_000;

type Viewport = { width: number; height: number };
type Band = { left: number; top: number; right: number; bottom: number };

/** Polls the En-route state (as the script's STATE reads it) until `ok` holds, up to `timeout`: true when it did, false when it never did. */
const reached = (page: Page, ok: (s: EnRouteRaw) => boolean, timeout: number, what: string): Promise<boolean> =>
  poll(() => enRouteRaw(page), (s) => !!s && ok(s), { timeout, every: 200, what }).then(
    () => true,
    () => false,
  );

/** Whether the En-route view shows a notice on the card now, its text matching `pattern`. */
const noticeSays = async (page: Page, pattern: RegExp): Promise<boolean> => {
  const text = await textNow(page.locator("[data-en-route-notice]"));
  return text !== null && pattern.test(text);
};

/** A 3D camera tucks a phone's Sheet to its title row: its Cameras button raises it to the switch again, so `camera` can be pressed. */
async function raiseSwitch(page: Page, group: Locator, camera: string): Promise<void> {
  const raise = page.locator("[data-sheet-head] button[aria-label='Cameras']");
  if (!(await raise.isVisible())) return;
  await raise.click();
  await group.getByRole("button", { name: camera, exact: true }).waitFor({ timeout: 10_000 });
}

/**
 * The flight followed on the map (JBU1897, no route), at `viewport`: returns the switch. It flies at `altitudeFt` on
 * `trackDeg` (westbound at 11,000 ft, as the fixture has it, unless asked), 420 kt over the ground, as the script's
 * own stub moves it.
 */
async function followOnMap(
  app: AppPage,
  viewport: Viewport,
  { hold = true, before = async () => {}, altitudeFt = 11000, trackDeg = 270 }: { hold?: boolean; before?: () => Promise<void>; altitudeFt?: number; trackDeg?: number } = {},
): Promise<Locator> {
  const page = app.page;
  await page.setViewportSize(viewport);
  await flatTerrainTiles(page);
  const t0 = Date.now() / 1000;
  // 0.0021 degrees of longitude a second at 33.7 degrees north: 420 kt.
  const track = (trackDeg * Math.PI) / 180;
  const [north, east] = [0.0021 * Math.cos((33.7 * Math.PI) / 180) * Math.cos(track), 0.0021 * Math.sin(track)];
  await stubApi(page, `/api/hex/${HEX}`, (r) => {
    const now = Date.now() / 1000;
    const aircraft = { id: HEX, callsign: CALLSIGN, typeCode: "A320", military: false, latitude: 33.7 + (now - t0) * north, longitude: -85.4 + (now - t0) * east, altitudeFt, onGround: false, groundSpeedKt: 420, trackDeg, verticalRateFpm: altitudeFt > 30000 ? 0 : 800 };
    return r.fulfill({ json: { hex: HEX, time: now, aircraft } });
  });
  await stubFlightLookup(page, CALLSIGN, { callsign: CALLSIGN, route: null });
  await before();
  await app.open("fixture=1", { hash: "#map=7/33.6/-84.4", hold });
  await page.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
  await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
  await page.locator("section[aria-label^='Selected flight']").locator("visible=true").waitFor({ timeout: 15_000 });
  await page.getByRole("button", { name: "Follow this flight" }).locator("visible=true").first().click();
  const group = page.getByRole("group", { name: "En-route camera" });
  await group.waitFor({ timeout: 30_000 });
  await settled(page);
  return group;
}

/** How much of the map shows at once: pixels unlike the map's most common colour, in the strip of map the Sheet leaves. A blank map is all one colour. */
function mapDetail(page: Page, shot: Buffer, band: Band): Promise<number> {
  return page.evaluate(
    async ([b64, { left, top, right, bottom }]) => {
      const img = await new Promise<HTMLImageElement>((res) => {
        const i = new Image();
        i.onload = () => res(i);
        i.src = `data:image/png;base64,${b64}`;
      });
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const x = c.getContext("2d")!;
      x.drawImage(img, 0, 0);
      const d = x.getImageData(left, top, Math.max(1, right - left), Math.max(1, bottom - top)).data;
      const counts = new Map<string, number>();
      for (let i = 0; i < d.length; i += 4) {
        const k = `${d[i] >> 3},${d[i + 1] >> 3},${d[i + 2] >> 3}`;
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
      const common = [...counts.values()].sort((a, b) => b - a)[0];
      return d.length / 4 - common;
    },
    [shot.toString("base64"), band] as const,
  );
}

/** The followed aircraft's model paint (Light's selection colour, PALETTES.light.selected) in a screenshot: the box round it, or null with none. */
function modelBox(page: Page, shot: Buffer): Promise<Band | null> {
  return page.evaluate(async (b64) => {
    const img = await new Promise<HTMLImageElement>((res) => {
      const i = new Image();
      i.onload = () => res(i);
      i.src = `data:image/png;base64,${b64}`;
    });
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const x = c.getContext("2d")!;
    x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, img.width, img.height).data;
    let [l, t, r, b] = [Infinity, Infinity, -1, -1];
    for (let y = 0; y < img.height; y++) {
      for (let i = 0; i < img.width; i++) {
        const k = (y * img.width + i) * 4;
        if (Math.abs(d[k] - 0x6d) + Math.abs(d[k + 1] - 0x28) + Math.abs(d[k + 2] - 0xd9) < 90) [l, t, r, b] = [Math.min(l, i), Math.min(t, y), Math.max(r, i), Math.max(b, y)];
      }
    }
    return r < 0 ? null : { left: l, top: t, right: r, bottom: b };
  }, shot.toString("base64"));
}

/** The camera switch's rows (its buttons' distinct tops) and whether its buttons fit inside it; null with no switch on show. */
const switchRows = (page: Page): Promise<{ rows: number; fits: boolean } | null> =>
  page.evaluate(() => {
    const g = [...document.querySelectorAll<HTMLElement>("[role='group'][aria-label='En-route camera']")].find((e) => e.offsetParent);
    if (!g) return null;
    return { rows: new Set([...g.querySelectorAll("button")].map((b) => Math.round(b.getBoundingClientRect().top))).size, fits: g.scrollWidth <= g.clientWidth };
  });

/**
 * Where the aircraft is drawn once the rig holds still, and whether it did (`settled`) within SETTLE_CAP_MS. The
 * rig's ease takes at most 0.25 s of it a frame (EnRouteRig), so under software GL, a frame every 0.6 to 0.8 s, it
 * runs at a third of real time: from a cruise start its 11 km height offset shrinks to 0.70 of itself a drawn frame
 * and takes about 30 of them (some 20 s, more on a loaded machine) to come within a pixel. Judged by stillness alone,
 * never by where the framing point is, so a framing that is off still fails its check: under SETTLE_PX across
 * SETTLE_FRAMES frames bounds what is left of the ease to about 1 px. A read with no new frame drawn since the last is
 * no evidence; a count that went back (the layer made again) starts the judgement afresh.
 */
async function settledAt(page: Page): Promise<{ at: { x: number; y: number } | null; settled: boolean }> {
  let last: { x: number; y: number; frames: number } | null = null;
  let still: { x: number; y: number } | null = null;
  await poll(
    async () => {
      const now = await aircraftDrawnAtFrames(page);
      if (!now) return false;
      if (last && now.frames >= last.frames && now.frames - last.frames < SETTLE_FRAMES) return false;
      if (last && now.frames >= last.frames && Math.hypot(now.x - last.x, now.y - last.y) < SETTLE_PX) {
        still = { x: now.x, y: now.y };
        return true;
      }
      last = now;
      return false;
    },
    (done) => done,
    { timeout: SETTLE_CAP_MS, every: SETTLE_MS, what: "the drawn aircraft to hold still" },
  ).catch(() => false);
  return still ? { at: still, settled: true } : { at: await aircraftDrawnAt(page), settled: false };
}

/** The aircraft once settled against the strip of map the Sheet leaves (under the top bar and above the Sheet, or beside the docked panel): whether its origin and its whole model are in it. */
async function framedInBand(page: Page) {
  const { at, settled } = await settledAt(page);
  const band = await freeStripOf(page);
  const model = await modelBox(page, await page.screenshot());
  const inBand = !!at && at.y > band.top && at.y < band.bottom && at.x > band.left && at.x < band.right;
  const clear = !!model && model.top > band.top && model.bottom < band.bottom && model.left > band.left && model.right < band.right;
  return { at, settled, band, model, inBand, clear };
}

/** The En-route state without the credit (as the script reported it). */
const stateWithoutCredit = async (page: Page) => {
  const s = await enRouteRaw(page);
  return s ? { ...s, credit: undefined } : s;
};

const SMALL_SCREENS: [string, Viewport][] = [
  ["phone", { width: 375, height: 812 }],
  ["small phone", { width: 320, height: 700 }],
  ["tablet", { width: 768, height: 1024 }],
];

const CRUISE_SCREENS: [string, Viewport, string[]][] = [
  ["phone", { width: 375, height: 812 }, ["Chase", "Side", "Top"]],
  ["small phone", { width: 320, height: 700 }, ["Chase", "Side", "Top"]],
  ["tablet", { width: 768, height: 1024 }, ["Chase", "Side", "Top"]],
  ["wide", { width: 1440, height: 900 }, ["Chase"]],
];

test.describe("the En-route view joining the Journey @gpu", () => {
  /**
   * Criterion 4: the switch at phone (375 and 320 wide) and tablet sizes, one row, into Chase, Side and Top with the
   * aircraft in the strip of map the Sheet leaves, the hillshade and sky on in 3D only, and the map never blank on
   * the way back.
   */
  for (const [name, viewport] of SMALL_SCREENS) {
    test(`${name} (${viewport.width}x${viewport.height}): the switch on one row, uncovered; Chase, Side and Top frame the aircraft in the strip the Sheet leaves; Map is never blank on the way back`, async ({ app, page, consoleProblems }) => {
      test.setTimeout(20 * 60_000);
      const group = await followOnMap(app, viewport);

      // Every button of the switch on screen and not covered by anything (the foot's controls, the search).
      const buttons = await group.getByRole("button").all();
      const reachable: { label: string; inside: boolean; hit: boolean | null; height: number }[] = [];
      for (const b of buttons) {
        const box = await b.boundingBox();
        const label = ((await b.textContent()) ?? "").trim();
        const hit = box && (await page.evaluate(([x, y, label]) => document.elementFromPoint(x, y)?.closest("button")?.textContent?.trim() === label, [box.x + box.width / 2, box.y + box.height / 2, label] as const));
        reachable.push({ label, inside: !!box && box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height, hit, height: box?.height ?? 0 });
      }
      expect.soft(
        { count: reachable.length, allReachable: reachable.every((r) => r.inside && r.hit && r.height >= 43.5), reachable },
        `en-route ${name} (${viewport.width}x${viewport.height}): the Journey card shows the switch, every camera on screen, uncovered and at least 44 px tall`,
      ).toMatchObject({ count: 5, allReachable: true });
      const rows = await switchRows(page);
      expect.soft(rows, `en-route ${name}: the switch's five cameras are one row`).toEqual({ rows: 1, fits: true });
      const flatAir = await mapAir(page);

      // Chase, Side and Top: the aircraft framed in the band between the card and the controls at the foot, the whole model clear of the card.
      for (const camera of ["Chase", "Side", "Top"]) {
        await raiseSwitch(page, group, camera);
        await group.getByRole("button", { name: camera, exact: true }).click();
        const on = await reached(page, (s) => s.camera === camera.toLowerCase() && s.pressed === camera && !!s.terrain && s.layer === "custom" && s.drawn > 5, 60_000, `${camera} on`);
        if (camera === "Chase") {
          // The rig eases the tilt in (EASE_S 0.7 s, at most 0.25 s of it a frame) from the flat map's, and settles at
          // Chase's 75 degrees at every size; software GL draws a frame every half second or so, so a fixed count of
          // frames drawn says nothing of how far in it is: wait for the tilt, up to 30 s, then read once.
          const tilted = on && (await reached(page, (s) => s.camera === "chase" && s.pitch > 60, 30_000, "Chase tilted"));
          expect.soft({ tilted, state: await stateWithoutCredit(page) }, `en-route ${name}: Chase comes on (terrain, the aircraft's model, the map tilted behind it)`).toMatchObject({ tilted: true });
        }
        // Beyond the script: the shared framing check (en-route-camera-framing.ts), the camera's bearing and pitch against
        // the westbound track, climbing at 800 ft a minute.
        await expectFramed(page, camera.toLowerCase() as Camera, `journey ${name}`);
        const framed = await framedInBand(page);
        expect.soft({ on, ...framed }, `en-route ${name}: in ${camera} the aircraft stands in the strip of map the Sheet leaves, the whole model clear of the top bar and the Sheet`).toMatchObject({ on: true, settled: true, inBand: true, clear: true });
        if (camera === "Top") {
          const air = await mapAir(page);
          expect.soft(
            { ok: !!air && !!flatAir && air.hillshade && air.sky !== air.horizon && !flatAir.hillshade && flatAir.sky === flatAir.horizon, air, flatAir },
            `en-route ${name}: a 3D camera shades the relief (a hillshade layer) and has a sky apart from its horizon, unlike the flat map's`,
          ).toMatchObject({ ok: true });
        }
      }

      // Back to Map: the map eases back out, and shows the map all the way (no blank frame as it lands on Map).
      // Read once the switch is up again: the strip is the one the Map press leaves.
      await raiseSwitch(page, group, "Map");
      const strip = await freeStripOf(page);
      const band = { left: Math.round(strip.left + 8), top: Math.round(strip.top + 8), right: Math.round(strip.right - 8), bottom: Math.round(strip.bottom - 8) };
      await group.getByRole("button", { name: "Map", exact: true }).click();
      const details: number[] = [];
      // Over 4 s, and at least four shots: under software GL the last 3D frame (Top's, with the relief) can hold the first shot for seconds.
      const end = Date.now() + 4_000;
      const cap = Date.now() + 20_000;
      while ((Date.now() < end || details.length < 4) && Date.now() < cap) details.push(await mapDetail(page, await page.screenshot(), band));
      const flat = await reached(page, (s) => s.camera === "map" && s.pressed === "Map" && s.terrain === null && s.layer === null, 15_000, "Map, flat");
      expect.soft({ flat, state: await stateWithoutCredit(page) }, `en-route ${name}: Map takes the terrain and the model off again`).toMatchObject({ flat: true });
      const backAir = await mapAir(page);
      expect.soft(!!backAir && !backAir.hillshade, `en-route ${name}: Map takes the hillshade off and has its own sky back`).toBe(true);
      expect.soft(backAir, `en-route ${name}: Map takes the hillshade off and has its own sky back`).toEqual(flatAir);
      const area = (band.right - band.left) * (band.bottom - band.top);
      expect.soft(
        { enoughShots: details.length > 3, neverBlank: Math.min(...details) > area * 0.002, shots: details.length, leastDetail: Math.min(...details), area },
        `en-route ${name}: going back to Map the map is never blank (every screenshot over 4 s shows map detail beside the Sheet)`,
      ).toMatchObject({ enoughShots: true, neverBlank: true });
      expect.soft(await page.locator("section[aria-label^='Followed flight']").count(), `en-route ${name}: the journey runs on, console clean`).toBeGreaterThan(0);
      expect.soft(consoleProblems, `en-route ${name}: the journey runs on, console clean`).toEqual([]);
    });
  }

  /**
   * At a cruise altitude (39,000 ft) and on a track with a northward part (020), where sightPlacement's centre is
   * kilometres out along the look: the small-screen band checks again, and the wide screen's Chase framing. The
   * aircraft's place in the frame once moved with the height (the centre went out on the sphere, the map's eye came
   * back along its Mercator line), off the card's band on a phone and down the frame on a wide screen.
   */
  for (const [name, viewport, cameras] of CRUISE_SCREENS) {
    test(`cruise ${name} (${viewport.width}x${viewport.height}, FL390, track 020): ${cameras.join(", ")} ${cameras.length > 1 ? "draw" : "draws"} the aircraft on the framing point in the strip the Sheet leaves`, async ({ app, page, consoleProblems }) => {
      test.setTimeout(15 * 60_000);
      const group = await followOnMap(app, viewport, { altitudeFt: 39000, trackDeg: 20 });
      for (const camera of cameras) {
        await raiseSwitch(page, group, camera);
        await group.getByRole("button", { name: camera, exact: true }).click();
        const on = await reached(page, (s) => s.camera === camera.toLowerCase() && s.pressed === camera && !!s.terrain && s.layer === "custom" && s.drawn > 5 && (s.camera !== "chase" || s.pitch > 60), 60_000, `${camera} on`);
        // Within a few pixels of the framing point (the old maths put it 116 px off on a wide screen at FL390).
        // Read once the camera holds still (settledAt): an unsettled read fails as one, not as a framing miss.
        // Beyond the script: the shared framing check (en-route-camera-framing.ts), the camera's bearing and pitch against
        // the track (020, level at FL390).
        await expectFramed(page, camera.toLowerCase() as Camera, `journey cruise ${name}`, { track: 20, climbDeg: 0 });
        const framed = await framedInBand(page);
        const point = await mapFramingPoint(page);
        const off = framed.at ? Math.round(Math.hypot(framed.at.x - point.x, framed.at.y - point.y)) : Infinity;
        if (name === "wide") {
          expect.soft(
            { on, settled: framed.settled, inBand: framed.inBand, onPoint: off <= 4, at: framed.at, point, off, band: framed.band },
            `en-route cruise ${name} (${viewport.width}x${viewport.height}, FL390, track 020): Chase draws the aircraft on the map's framing point, as at 11,000 ft, beside the docked panel`,
          ).toMatchObject({ on: true, settled: true, inBand: true, onPoint: true });
        } else {
          expect.soft(
            { on, ...framed, onPoint: off <= 4, point, off },
            `en-route cruise ${name} (${viewport.width}x${viewport.height}, FL390, track 020): in ${camera} the aircraft stands on the band's framing point in the strip of map the Sheet leaves, the whole model clear of the top bar and the Sheet`,
          ).toMatchObject({ on: true, settled: true, inBand: true, clear: true, onPoint: true });
        }
      }
      expect.soft(consoleProblems, `en-route cruise ${name}: console clean`).toEqual([]);
    });
  }

  test.describe("the layer's module failing", () => {
    // The refused chunk is a failed load the console reports; the script asked nothing of the console here.
    test.use({ cleanConsole: false });

    test("wide (1440x900): the switch is one row on the flight card; the aircraft's layer failing to load returns the view to Map with the card's notice", async ({ app, page }) => {
      test.setTimeout(5 * 60_000);
      // The module is a chunk loaded on the first 3D pick: from the Follow on, a chunk with the layer's shader in it fails.
      let armed = false;
      let refused = 0;
      const group = await followOnMap(app, { width: 1440, height: 900 }, {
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
      const rows = await switchRows(page);
      expect.soft(rows, "en-route wide (1440x900): the switch's five cameras are one row on the flight card in the column").toEqual({ rows: 1, fits: true });
      armed = true;
      await group.getByRole("button", { name: "Chase", exact: true }).click();
      const back = await poll(
        async () => ({ s: await enRouteRaw(page), notice: await noticeSays(page, /not available/) }),
        ({ s, notice }) => !!s && s.camera === "map" && s.pressed === "Map" && notice,
        { timeout: 30_000, every: 200, what: "Map again with the not-available notice" },
      ).then(
        () => true,
        () => false,
      );
      const flat = await reached(page, (s) => s.terrain === null && s.layer === null, 15_000, "terrain and layer off");
      const notice = await page.locator("[data-en-route-notice]").innerText().catch(() => "");
      expect.soft({ refused: refused > 0, back, flat, refusedCount: refused, notice }, "en-route fallback: the aircraft's layer failing to load returns the view to Map, terrain off, with the card's notice").toMatchObject({ refused: true, back: true, flat: true });
    });
  });

  test("a frame rate that stays under 20 fps returns the view to Map after a few seconds, with the card's short-lived notice", async ({ app, page, lane }) => {
    test.setTimeout(5 * 60_000);
    // Software GL draws Chase at a few frames a second: without `fps=hold` the view gives up after a few seconds. A
    // GPU draws it fast, so there the frames are throttled to that rate (support/frames.ts).
    const group = await followOnMap(app, { width: 1440, height: 900 }, { hold: false, before: async () => (lane === "gpu" ? throttleFrames(page, 8) : undefined) });
    // How long Chase stayed on is read from the page's own frames (the ease's clock, the one the frame watch keeps),
    // not from when a poll first saw it: a loaded machine can see Chase on late and so shorten the stay.
    await recordShareFrames(page);
    await group.getByRole("button", { name: "Chase", exact: true }).click();
    const on = await reached(page, (s) => !!s.terrain && s.layer === "custom", 30_000, "Chase on").then((ok) => (ok ? Date.now() : null));
    const back = await poll(
      async () => ({ s: await enRouteRaw(page), notice: await noticeSays(page, /could not keep up/) }),
      ({ s, notice }) => !!s && s.camera === "map" && s.pressed === "Map" && notice,
      { timeout: 40_000, every: 200, what: "Map again with the could-not-keep-up notice" },
    ).then(
      () => Date.now(),
      () => null,
    );
    const flat = await reached(page, (s) => s.terrain === null && s.layer === null, 15_000, "terrain and layer off");
    const fps = await page.evaluate(
      () =>
        new Promise<number>((res) => {
          const t: number[] = [];
          const f = (n: number) => {
            t.push(n);
            if (n - t[0] < 1000) requestAnimationFrame(f);
            else res(Math.round(t.length / ((n - t[0]) / 1000)));
          };
          requestAnimationFrame(f);
        }),
    );
    // Chase began at the first frame with any share of the 3D view (the frame watch starts on it). The watch gives
    // way on a frame that still draws the 3D view; the next frame's share falls (the ease turned toward 0, or the
    // return timer dropped the view: a fresh ease, whose clock is then null), so the stay ends at the frame before.
    const frames = await shareFrames(page);
    const roseAt = firstRise(frames);
    const fellAt = roseAt < 0 ? -1 : frames.findIndex((f, k) => k > roseAt && f.share < frames[k - 1].share);
    const chaseMs = roseAt >= 0 && fellAt > 0 ? frames[fellAt - 1].at - frames[roseAt].at : null;
    expect.soft(
      { on: !!on, back: !!back, flat, afterLongEnough: chaseMs !== null && chaseMs >= 2_500, secondsInChase: chaseMs === null ? null : chaseMs / 1000, framesRecorded: frames.length, fpsOnMap: fps },
      "en-route fallback: a frame rate that stays under 20 fps returns the view to Map after a few seconds, with the card's notice",
    ).toMatchObject({ on: true, back: true, flat: true, afterLongEnough: true });
    // The notice goes after a while: the strip under the top bar takes it away (or shows the next notice in its place).
    const gone = await poll(
      async () => !((await textNow(page.locator("[data-en-route-notice]"))) ?? "").trim(),
      (v) => v,
      { timeout: 15_000, every: 200, what: "the notice gone" },
    ).then(
      () => true,
      () => false,
    );
    expect.soft(gone, "en-route fallback: the notice is short-lived").toBe(true);
  });

  /** Criteria 1 and 2: Chase picked in Atlanta's Diorama, ridden gate to gate into Charlotte's. */
  test("gate to gate: Chase picked in Atlanta's Diorama is held, takes over on the map, holds across the way, eases into the flat shot without a step, and Charlotte's Diorama opens in Approach", async ({ app, page, consoleProblems }) => {
    test.setTimeout(CAP_MS + 10 * 60_000);
    await flatTerrainTiles(page);
    await app.open("fixture=journey&flight=DAL1947&fixtureFrom=150");
    const card = page.locator("section[aria-label^='Selected flight']");
    await expect(page.locator("section[aria-label^='Selected flight'] h2").first()).toHaveText("DAL1947", { timeout: 120_000 });
    await expect(card.first()).toContainText("Departing", { timeout: 120_000 }).catch(() => {});
    const follow = card.getByRole("button", { name: "Follow this flight" }).last();
    let started = false;
    for (let attempt = 1; attempt <= 3 && !started; attempt++) {
      if ((await follow.getAttribute("aria-pressed")) === "true") await follow.click();
      await follow.click();
      started = await page.locator("[data-journey]").first().waitFor({ state: "attached", timeout: 30_000 }).then(
        () => true,
        () => false,
      );
    }
    expect.soft(started, "en-route journey: Follow starts the journey in Atlanta's Diorama").toBe(true);
    if (!started) return;

    // Chase, picked on the flight card while the flight is still in the origin's Diorama.
    const group = card.getByRole("group", { name: "En-route camera" });
    const offered = await group.waitFor({ timeout: 15_000 }).then(
      () => true,
      () => false,
    );
    const offeredIn = (await rideSample(page)).stage;
    expect.soft({ offered, stage: offeredIn }, "en-route journey: the flight card offers the En-route cameras while the journey is in the origin's Diorama").toEqual({ offered: true, stage: "origin" });
    if (!offered) return;
    await group.getByRole("button", { name: "Chase", exact: true }).click();
    await expect.soft(group.getByRole("button", { name: "Chase", exact: true }), "en-route journey: Chase is pressed in the origin's Diorama").toHaveAttribute("aria-pressed", "true", { timeout: 10_000 });
    const held = await steady(async () => {
      const s = await rideSample(page);
      return { stage: s.stage, pressed: s.pressed, camera: s.camera, terrain: s.terrain, layer: s.layer };
    }, "the held Chase to hold");
    expect.soft(
      { stage: held.stage, pressed: held.pressed, camera: held.camera, terrain: held.terrain, layer: held.layer },
      "en-route journey: Chase picked in the origin's Diorama is pressed there, but held: the map under the Diorama stays flat, with no terrain or model",
    ).toEqual({ stage: "origin", pressed: "Chase", camera: "map", terrain: false, layer: null });

    // Ride it gate to gate, sampling, until Charlotte's Diorama has the flight; the page records each drawn frame.
    await recordShareFrames(page);
    const samples: RideSample[] = [];
    const begun = Date.now();
    let moved = Date.now();
    let seen = "";
    let stuck: string | null = null;
    await poll(
      async () => {
        const s = await rideSample(page);
        samples.push(s);
        if (s.stage === "destination" || s.stage === "arrived") return true;
        const sig = `${s.card}|${s.stage}`;
        if (sig !== seen) {
          seen = sig;
          moved = Date.now();
        }
        if (Date.now() - moved > STALL_MS) stuck = `nothing new for ${STALL_MS / 1000} s at ${JSON.stringify(s)}`;
        else if (Date.now() - begun > CAP_MS) stuck = `still going after ${CAP_MS / 60_000} minutes at ${JSON.stringify(s)}`;
        return stuck !== null;
      },
      (done) => done,
      { timeout: CAP_MS + 60_000, every: 300, what: "the ride to reach Charlotte or stall" },
    );
    const onMap = samples.filter((s) => s.stage === "map");
    expect.soft(
      { stuck, samplesOnMap: onMap.length > 0, endedOffMap: samples.at(-1)?.stage !== "map", count: onMap.length },
      "en-route journey: the flight is ridden out of Atlanta, across the map and handed into Charlotte's Diorama",
    ).toMatchObject({ stuck: null, samplesOnMap: true, endedOffMap: true });

    // Criterion 2: once out of the origin's Diorama, the chosen Chase takes over: terrain, the model, the tilt.
    const takeover = onMap.findIndex((s) => s.camera === "chase" && s.terrain && s.layer === "custom" && s.drawn > 5 && (s.pitch ?? 0) > 60);
    expect.soft(
      { takenOver: takeover >= 0, seconds: takeover >= 0 ? (onMap[takeover].t - onMap[0].t) / 1000 : null, sample: takeover >= 0 ? onMap[takeover] : onMap.slice(0, 3) },
      "en-route journey: leaving the origin's Diorama, the Chase chosen there takes over (terrain, the aircraft's model, the map tilted behind it)",
    ).toMatchObject({ takenOver: true });
    // Judged on the drawn frames, not the samples: on a fast GPU the whole ease can fall between two samples, and the
    // Diorama's map is already tilted, so the first sample on the map may already count as taken over. The ease in is
    // the frames from the last flat one (share 0) to the first at the full share: each step rises, by no more than the
    // ease's pace allows in the time between the two frames (tiltStep's `paced`), so half the 3D view takes at least
    // half the ease's time; how many frames that is depends on the frame rate. The first frame of the 3D view holds no
    // more of it than the ease allows for the time since the last flat frame (on a GPU a sliver, on software GL's one
    // slow frame maybe past half), so it never snaps in, at any frame rate.
    const recorded = await shareFrames(page);
    const riseAt = firstRise(recorded);
    const flatAt = riseAt - 1;
    const fullAt = riseAt < 0 ? -1 : recorded.findIndex((f, k) => k >= riseAt && f.share >= 1);
    const easeIn = flatAt >= 0 ? recorded.slice(flatAt, fullAt < 0 ? undefined : fullAt + 1) : [];
    const steps = easeIn.slice(1).map((f, k) => ({ ...tiltStep(easeIn[k], f), rises: f.share >= easeIn[k].share, at: f.at }));
    const unpaced = steps.find((s) => !s.paced || !s.rises) ?? null;
    const halfAt = easeIn.findIndex((f) => f.share >= 0.5);
    const first3D = firstOfEase(easeIn);
    expect.soft(
      {
        flatFirst: flatAt >= 0 && recorded[flatAt].share === 0,
        firstWithinEase: first3D !== null && first3D.share <= first3D.allowed,
        first3D,
        reachesHalf: halfAt > 0,
        everyStepPaced: steps.length > 0 && unpaced === null,
        halfTookMs: halfAt > 0 ? Math.round(easeIn[halfAt].at - easeIn[0].at) : null,
        framesToHalf: halfAt,
        framesToFull: easeIn.length - 1,
        largestGapMs: Math.round(Math.max(0, ...steps.map((s) => s.gapMs))),
        unpaced,
        first: easeIn.slice(0, 3),
      },
      "en-route journey: until it has, the flat map hands out of the Diorama as usual (the 3D view eases in from the flat shot, never snapping in)",
    ).toMatchObject({ flatFirst: true, firstWithinEase: true, reachesHalf: true, everyStepPaced: true });
    // Held all the way: the card keeps Chase pressed on the map until the Handover.
    const unheld = onMap.filter((s) => s.pressed !== "Chase");
    expect.soft({ unheld: unheld.length, first: unheld[0] ?? null, samples: onMap.length }, "en-route journey: Chase holds across the way, pressed on the Journey card until the Handover").toMatchObject({ unheld: 0 });

    // Arriving, Chase holds through the Handover band's outer stretch, over Charlotte's Diorama, until the journey's
    // own shot is where the Diorama covers the map; only then does it ease into that flat shot (share to 0, terrain
    // off) as the Handover takes the flight. The ease itself is judged below (the tilt never steps), and the map
    // under Charlotte's Diorama flat after it.
    const last3D = onMap.findLastIndex((s) => s.terrain);
    expect.soft(
      { found: last3D >= 0, airport: onMap[last3D]?.airport, camera: onMap[last3D]?.camera, index: last3D, of: onMap.length, sample: onMap[last3D] },
      "en-route journey: arriving, Chase holds over Charlotte's Diorama until the Handover, then eases into the journey's own flat shot",
    ).toMatchObject({ found: true, airport: "clt", camera: "chase" });
    // The ease is continuous: no frame-to-frame step in the tilt like the old snap back to Map (75 to 60 degrees at
    // once). Judged drawn frame to drawn frame, by the time between them on the ease's clock (judgeFrames): software
    // GL draws slowly. That clock may run no faster than the page's own, or it would excuse a jump; the page's time is
    // read as each frame renders, which lags the frame's own time by up to a slow frame, hence the slack.
    const frames = await shareFrames(page);
    const from = onMap[Math.max(0, takeover - 1)]?.t ?? Infinity;
    const ridden = frames.filter((f) => f.t >= from && f.t <= (onMap.at(-1)?.t ?? 0));
    const { judged, worst } = judgeFrames(ridden);
    const easeMs = ridden.slice(1).reduce((sum, f, k) => sum + Math.max(0, f.at - ridden[k].at), 0);
    const wallMs = ridden.length ? ridden[ridden.length - 1].t - ridden[0].t : 0;
    expect.soft(
      {
        judgedSome: judged.length > 0,
        everyPairOk: judged.every((j) => j.ok),
        easeNoFasterThanPage: easeMs <= wallMs * 1.05 + 2000,
        pairs: judged.length,
        frames: ridden.length,
        recorded: frames.length,
        easeMs: Math.round(easeMs),
        wallMs: Math.round(wallMs),
        worst: worst ? { ...worst, verdict: worst.ok ? "largest" : worst.paced ? "tilt stepped" : "share outran its ease", frames: [ridden[worst.from], ridden[worst.to]] } : null,
      },
      `en-route journey: the camera's tilt never steps on the way (under ${TILT_STEP_DEG} degrees between drawn frames close together, else what the share's ease explains in the time between them)`,
    ).toMatchObject({ judgedSome: true, everyPairOk: true, easeNoFasterThanPage: true });

    // Charlotte's Diorama opens in its Approach camera when it has one for the flight, else Orbit.
    const mode = await poll(() => dioramaRigModeNow(page), (m) => !!m, { timeout: 10_000, what: "the Diorama rig's camera" }).catch(() => null);
    const offeredModes = (await page.locator("[role='group'][aria-label='Camera'] button, [aria-label='Camera'] button").allTextContents()).map((t) => t.trim());
    expect.soft({ approachOrOrbit: mode === "approach" || mode === "orbit", mode, offeredModes }, "en-route journey: Charlotte's Diorama takes the flight in its Approach camera (Orbit when it has none for the flight)").toMatchObject({ approachOrOrbit: true });
    const flat = await enRouteRaw(page);
    expect.soft(flat ? { camera: flat.camera, terrain: flat.terrain, layer: flat.layer } : flat, "en-route journey: the map under the destination's Diorama is flat again, the En-route camera back to Map").toEqual({ camera: "map", terrain: null, layer: null });
    expect.soft(consoleProblems, "en-route journey: console stays clean").toEqual([]);
  });
});
