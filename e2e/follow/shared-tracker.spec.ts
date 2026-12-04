import { toGeo } from "../../src/lib/geo";
import { makeAircraft } from "../support/aircraft";
import { poll } from "../support/app";
import { journeyHasFix, type SharedFrame, sharedFrame } from "../support/fiber";
import { expect, test } from "../support/test";

/**
 * Ported from scripts/smoke-shared-tracker.mjs: the page's one tracker (#20, docs/adr/0001-one-shared-tracker.md).
 * On the live code path (no fixture; every API route the page reads is stubbed, on the wall's clock) a flight over
 * Atlanta is followed, and inside one animation frame the Diorama, the World map and the Journey are asked where
 * it is: one tracker, read at one moment, one pose, 12 s behind live; the airport feed's fixes and the journey's
 * own are one aircraft's.
 */

const ATL = { latitude: 33.6367, longitude: -84.4281 };
const HEX = "a4c2e7";
const CALLSIGN = "DAL1947";

/** Metres between two [latitude, longitude]. */
const apart = (a: number[], b: number[]) => Math.hypot((a[0] - b[0]) * 111_195, (a[1] - b[1]) * 111_195 * Math.cos((a[0] * Math.PI) / 180));

/** The picture plays this far behind the feed, seconds (the Tracker's PLAYBACK_DELAY): the journey's own reads are drawn this long after its first. */
const PLAYBACK_S = 12;

/** The frames are read this far apart, ms: a sampling window of 20 frames over about three seconds, not a wait for a state. */
const FRAME_GAP_MS = 150;

test.describe("one shared tracker for the Diorama, the World map and the Journey", () => {
  // /api/status is answered 404 (no status for the flight), which Chrome logs as a failed resource: the smoke counted page errors only.
  test.use({ cleanConsole: false });

  test("they read one tracker at one moment and draw the followed flight at one place, 12 s behind live", async ({ app, page }) => {
    test.setTimeout(4 * 60_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    const T0 = Date.now() / 1000;
    /** The flight at `t`, wall seconds: climbing out east of the field at 80 m/s and 2,000 ft a minute (a departure, so Follow makes a journey of it). */
    const flightAt = (t: number) => {
      const x = 1_500 + 80 * (t - T0);
      const [latitude, longitude] = toGeo(ATL, x, 0);
      return { x, y: 0, latitude, longitude, altitudeFt: 1_600 + (2_000 / 60) * (t - T0) };
    };
    const regionAircraft = (t: number, age: number) => {
      const p = flightAt(t - age);
      return { id: HEX, callsign: CALLSIGN, typeCode: "A321", military: false, latitude: p.latitude, longitude: p.longitude, altitudeFt: p.altitudeFt, onGround: false, groundSpeedKt: 155.5, trackDeg: 90, verticalRateFpm: 2_000, positionAgeS: age };
    };
    const trafficAircraft = (t: number, age: number) => {
      const p = flightAt(t - age);
      return makeAircraft({ ...regionAircraft(t, age), registration: "N123DN", x: p.x, y: p.y, positionAge: age, squawk: "1200" });
    };
    // Every route the page reads, answered on the wall's clock: the airport feed lists the fix 0.5 s old, the map's
    // regions 0.7 s ahead of it, the journey's hex 1 s old.
    const under = (prefix: string) => (u: URL) => u.pathname.startsWith(prefix);
    await page.route(under("/api/traffic/atl"), (r) => {
      const t = Date.now() / 1000;
      return r.fulfill({ json: { airport: "atl", time: t, aircraft: [trafficAircraft(t, 0.5)], routes: {} } });
    });
    await page.route(under("/api/region/"), (r) => {
      const t = Date.now() / 1000 + 0.7;
      return r.fulfill({ json: { cell: { latitude: 32, longitude: -84 }, time: t, aircraft: [regionAircraft(t, 1.2)] } });
    });
    await page.route(under(`/api/hex/${HEX}`), (r) => {
      const t = Date.now() / 1000;
      return r.fulfill({ json: { hex: HEX, time: t, aircraft: regionAircraft(t, 1) } });
    });
    await page.route(under("/api/counts"), (r) => r.fulfill({ json: { counts: {} } }));
    await page.route(under("/api/flight/"), (r) => r.fulfill({ json: { callsign: CALLSIGN, route: null } }));
    await page.route(under("/api/weather/"), (r) => r.fulfill({ json: { station: "KATL", raw: "", wind: { directionDeg: 270, speedKt: 8, gustKt: null, variable: false, range: null } } }));
    await page.route(under("/api/status/"), (r) => r.fulfill({ status: 404, body: "" }));
    await page.route(under("/api/squawk/"), (r) => r.fulfill({ json: { aircraft: [] } }));
    // The live path: no fixture, so no fps=hold either (the page has no 3D camera on here).
    await app.open(`airport=atl&flight=${CALLSIGN}`, { hold: false });
    // The picture plays 12 s behind the feed: the flight is drawn once the first answer is that old.
    const card = page.locator("section[aria-label^='Selected flight']").filter({ visible: true });
    await expect(card.locator("h2"), "the live page draws the stubbed flight over Atlanta and selects it").toHaveText(CALLSIGN, { timeout: 90_000 });
    await card.getByRole("button", { name: "Follow this flight" }).click();
    await poll(() => journeyHasFix(page), (ok) => ok, { timeout: 30_000, what: "the journey's first fix" });
    const first = await poll(() => sharedFrame(page, HEX), (f) => typeof f.dioramaAt === "number", { timeout: 30_000, what: "the three views read in one frame" });
    // Once the picture has played past the journey's first reads (they are drawn PLAYBACK_S after they come), with the
    // flight in all three views, listed by the airport feed and the journey's, merged from more than three samples.
    await poll(
      () => sharedFrame(page, HEX),
      (f) => f.dioramaAt - first.dioramaAt >= PLAYBACK_S && !!(f.diorama && f.map && f.journey) && ["airport:atl", `hex:${HEX}`].every((k) => f.feeds.includes(k)) && f.samples > 3,
      { timeout: 60_000, every: 500, what: "the journey's own reads drawn in all three views, listed by the airport feed and the journey's" },
    );
    const frames: SharedFrame[] = [];
    for (let i = 0; i < 20; i++) {
      frames.push(await sharedFrame(page, HEX));
      // Measures time: twenty frames sampled FRAME_GAP_MS apart.
      await page.waitForTimeout(FRAME_GAP_MS);
    }
    const drawn = frames.filter((f) => f.diorama && f.map && f.journey);
    expect(drawn.length, `frames with the flight in all three views: ${JSON.stringify(frames[0])}`).toBeGreaterThan(10);
    expect.soft(drawn.every((f) => f.sameTracker && f.dioramaAt === f.mapAt && f.mapAt === f.journeyAt), `one tracker, one moment per frame: ${JSON.stringify(drawn[0])}`).toBe(true);
    const worst = Math.max(...drawn.map((f) => Math.max(apart(f.diorama!, f.map!), apart(f.diorama!, f.journey!), Math.abs(f.diorama![2] - f.map![2]), Math.abs(f.diorama![2] - f.journey![2]))));
    expect.soft(worst, "the followed flight at the same place in all three, within a millimetre").toBeLessThan(1e-3);
    // Where the flight was 12 s ago on the wall's clock, a metre or two either way for the frame's timing.
    const last = drawn.at(-1)!;
    const shouldBe = flightAt(last.dioramaAt - 12);
    expect.soft(apart(last.diorama!, [shouldBe.latitude, shouldBe.longitude]), "metres from where it was 12 s before the frame").toBeLessThan(40);
    expect.soft(last.feeds, "the airport feed's and the journey's fixes are one aircraft's").toEqual(expect.arrayContaining(["airport:atl", `hex:${HEX}`]));
    expect.soft(last.samples, "merged in time order: more than three samples").toBeGreaterThan(3);
    expect(errors, "no page errors").toEqual([]);
  });
});
