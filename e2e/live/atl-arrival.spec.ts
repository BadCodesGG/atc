import { freeStripOf } from "../../scripts/lib/sheet.mjs";
import { AIRPORTS } from "../../src/lib/airports";
import { metresBetween } from "../support/app";
import { type DrawnAircraft, drawnAircraft, type MapState, selectOnMap } from "../support/fiber";
import { expect, test } from "../support/test";
import { DRAWN, errorsOf, rideEveryCamera, turned, watchMissing } from "./cameras";

/**
 * The owner's bug as he met it: on this PC's GPU, on the live feed, a flight arriving into Atlanta (DAL599) was
 * followed and Cockpit would not change the view. The gpu-live lane (playwright.config.ts) is the real GPU with no
 * `fps=hold` on the real feed, so this spec finds a real arrival into ATL, follows it, and presses Chase, Cockpit,
 * Side and Top, proving each really switched the view: the camera on with terrain and the aircraft's layer, the
 * whole share of the view (the bug held it at 0), settled in that camera's own framing, its button pressed and a picture
 * drawn (cameras.ts `rideEveryCamera`).
 *
 * With no arrival into ATL in the sky just then nothing is judged: the run prints "NOT TESTED" with what it saw, and
 * the test is skipped, not passed. A map with no aircraft at all, a feed that answers for none of them, or an arrival
 * the map will not select is a failure, not an empty sky.
 */

const ATL = AIRPORTS.find((a) => a.code === "atl")!;
/** The World map over Atlanta, wide enough to draw the arrivals 150 km out. */
const VIEW = `#map=7.2/${ATL.latitude}/${ATL.longitude}`;
/** An arrival this far out at most: inside it the flight is on its way into ATL. */
const FAR_M = 150_000;
/** And at least this far: the cameras are judged before the Diorama takes over the view near the field. */
const NEAR_M = 50_000;
/** Below this the flight is descending toward ATL, not cruising past it. */
const DESCENDING_FPM = -300;
/** Below this altitude, and above the ground. */
const ARRIVAL_MAX_FT = 18_000;
/** The flight's track within this many degrees of the bearing to ATL. */
const TOWARD_DEG = 45;
/** How long the sky is watched for an arrival, and how long before one aircraft is asked about again (it may start down). */
const WATCH_MS = 120_000;
const ASK_AGAIN_MS = 30_000;
/** Kept this far inside the strip of map the Sheet leaves, so the click lands on the map. */
const MARGIN_PX = 60;

/** The initial bearing from `a` to `b`, degrees true. */
function bearingTo(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = Math.PI / 180;
  const y = Math.sin((b.lon - a.lon) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lon - a.lon) * r);
  return ((Math.atan2(y, x) / r) + 360) % 360;
}

/** The aircraft as our own /api/hex route answers it now. */
interface HexAircraft {
  callsign: string | null;
  latitude: number;
  longitude: number;
  altitudeFt: number;
  onGround: boolean;
  trackDeg: number | null;
  verticalRateFpm: number | null;
}

test.describe("an arrival into Atlanta on the live feed, on the real GPU @gpu-live", () => {
  // Errors only: a warning on the live feed (a slow tile, a stale answer) is not this spec's to judge.
  test.use({ cleanConsole: false });

  test("Chase, Cockpit, Side and Top each switch the view on a flight descending into ATL", async ({ app, page, consoleProblems }) => {
    test.setTimeout(10 * 60_000);
    const missing = watchMissing(page);
    await app.open("", { hash: VIEW });
    await app.waitForMap();
    const canvas = page.getByRole("region", { name: "World map of live air traffic" }).locator("canvas").first();
    await expect.poll(() => app.detail(canvas), { timeout: 60_000, intervals: [2_000], message: "the base map draws" }).toBeGreaterThan(DRAWN);

    // Aircraft drawn 50 to 150 km from ATL in the strip of map the Sheet leaves; each read from our own /api/hex for
    // its track and vertical rate: descending, below cruise, and heading for ATL.
    const strip = await freeStripOf(page);
    const inStrip = (a: DrawnAircraft) => a.x > strip.left + MARGIN_PX && a.x < strip.right - MARGIN_PX && a.y > strip.top + MARGIN_PX && a.y < strip.bottom - MARGIN_PX;
    const field = { lat: ATL.latitude, lon: ATL.longitude };
    const nearAtl = (a: DrawnAircraft) => {
      const d = metresBetween({ lat: a.at[1], lon: a.at[0] }, field);
      return d > NEAR_M && d < FAR_M && a.altitude < ARRIVAL_MAX_FT && !a.muted && inStrip(a);
    };
    /** The aircraft now: null when the feed has no position for it, undefined when the feed did not answer. */
    const read = async (a: DrawnAircraft): Promise<HexAircraft | null | undefined> => {
      const res = await page.request.get(`/api/hex/${a.id}`).catch(() => null);
      return res?.ok() ? (((await res.json()) as { aircraft?: HexAircraft | null }).aircraft ?? null) : undefined;
    };
    const arriving = (s: HexAircraft) =>
      !s.onGround &&
      s.trackDeg !== null &&
      s.verticalRateFpm !== null &&
      s.verticalRateFpm <= DESCENDING_FPM &&
      turned(s.trackDeg, bearingTo({ lat: s.latitude, lon: s.longitude }, field)) <= TOWARD_DEG;
    let picked: { drawn: DrawnAircraft; state: HexAircraft } | null = null;
    const seen = { drawn: 0, placed: 0, answered: 0, airborne: 0, rated: 0, arrivals: 0 };
    const asked = new Map<string, number>();
    const until = Date.now() + WATCH_MS;
    while (!picked && Date.now() < until) {
      const sky = await drawnAircraft(page);
      seen.drawn = Math.max(seen.drawn, sky.length);
      seen.placed = Math.max(seen.placed, sky.filter((a) => Number.isFinite(a.altitude) && a.at.every(Number.isFinite) && inStrip(a)).length);
      for (const a of sky.filter(nearAtl)) {
        if (Date.now() - (asked.get(a.id) ?? -Infinity) < ASK_AGAIN_MS) continue;
        asked.set(a.id, Date.now());
        const state = await read(a);
        if (state === undefined) continue;
        seen.answered++;
        if (!state) continue;
        if (!state.onGround) seen.airborne++;
        if (state.trackDeg !== null && state.verticalRateFpm !== null) seen.rated++;
        if (!arriving(state)) continue;
        seen.arrivals++;
        if (await selectOnMap(page, a.id).then(() => true, () => false)) {
          picked = { drawn: a, state };
          break;
        }
      }
      // Measures time: the feed's next poll, before the sky is read again for a new arrival.
      if (!picked) await page.waitForTimeout(5_000);
    }
    // Only an empty approach is skipped: a map that draws nothing, or a feed that answers for no aircraft or gives none of
    // several a track and vertical rate, is a fault.
    expect(seen.placed, `precondition: the map draws the live feed's aircraft round ATL, with an altitude, in the strip the Sheet leaves (${seen.drawn} drawn)`).toBeGreaterThan(0);
    if (asked.size) expect(seen.answered, `precondition: /api/hex answers for one of the ${asked.size} aircraft asked about`).toBeGreaterThan(0);
    if (seen.airborne >= 3) expect(seen.rated, `precondition: one of ${seen.airborne} airborne answers has a track and a vertical rate`).toBeGreaterThan(0);
    if (!picked) {
      expect(seen.arrivals, "an arrival into ATL was found, but a click on the map selected none of them").toBe(0);
      const why = `NOT TESTED: no flight on the live feed was descending into ATL 50 to 150 km out in ${WATCH_MS / 1000} s (${seen.drawn} aircraft on the map, ${asked.size} of them near ATL). This is the sky, not the app: run it again later.`;
      console.log(why);
      test.skip(true, why);
      return;
    }
    test.info().annotations.push({ type: "arrival", description: JSON.stringify(picked) });
    await expect(app.selectedCard, "the map's card shows the picked arrival").toBeVisible({ timeout: 15_000 });

    // Followed: the Journey card, the journey on the map, Map pressed.
    await app.follow();
    await expect(app.journeyCard, "Follow opens the Journey card").toBeVisible({ timeout: 30_000 });
    await expect(app.enRouteCameras, "the Journey card offers the En-route cameras").toBeVisible({ timeout: 30_000 });
    const flat: MapState = await app.waitForMapState((s) => s.stage === "map" && s.camera === "map" && !s.terrain, { timeout: 60_000, what: "precondition: the arrival's journey on the map, on Map" });

    await rideEveryCamera(app, canvas, flat, 60_000);

    // A 404 of a flight lookup that finds nothing airborne is a normal answer; any other 404, any other error, and any
    // uncaught one, fails.
    expect(errorsOf(consoleProblems), "no console error and no uncaught error").toEqual([]);
    expect(missing, "nothing the page asked for is missing").toEqual([]);
  });
});
