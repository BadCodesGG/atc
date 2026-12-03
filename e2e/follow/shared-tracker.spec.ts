import { fiber, GLOBE } from "../../scripts/lib/page.mjs";
import { poll } from "../support/app";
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
const R = 6371008.8;
const RAD = Math.PI / 180;

/** The same azimuthal equidistant metres as src/lib/geo.ts's toGeo. */
function toGeo(origin: { latitude: number; longitude: number }, x: number, y: number): [number, number] {
  const rho = Math.hypot(x, y);
  if (rho < 1e-9) return [origin.latitude, origin.longitude];
  const c = rho / R;
  const p0 = origin.latitude * RAD;
  const lat = Math.asin(Math.cos(c) * Math.sin(p0) + (y * Math.sin(c) * Math.cos(p0)) / rho);
  const lon = origin.longitude * RAD + Math.atan2(x * Math.sin(c), rho * Math.cos(p0) * Math.cos(c) - y * Math.sin(p0) * Math.sin(c));
  return [lat / RAD, lon / RAD];
}

const JOURNEY = fiber(`typeof c.stage === "string" && typeof c.hex === "string" && c.origin`, { state: true });
const TRAFFIC = fiber(`c.tracker && typeof c.tracker.at === "function" && c.view && typeof c.clock === "function"`, { from: "[role='application']", state: true });

/** Inside one animation frame: where each view has the flight, and the moment each read. */
const ONE_FRAME = `new Promise((resolve) => requestAnimationFrame(() => {
  const g = ${GLOBE};
  const j = ${JOURNEY};
  const traffic = ${TRAFFIC};
  if (!g || !j || !traffic) return resolve({ missing: [!g && "map", !j && "journey", !traffic && "traffic"].filter(Boolean) });
  const dioramaAt = traffic.clock();
  const d = traffic.tracker.at(dioramaAt).find((a) => a.id === "${HEX}");
  const tracker = g.sharedSky && g.sharedSky.tracker;
  const mapAt = g.trafficTime();
  const m = tracker ? tracker.one("${HEX}", mapAt, { frame: { latitude: 39, longitude: -96 } }) : null;
  const f = j.fix();
  resolve({
    sameTracker: !!tracker && g.sharedSky === j.sky,
    dioramaAt, mapAt, journeyAt: j.sky.time(),
    diorama: d ? [d.latitude, d.longitude, d.altitudeFt, d.headingDeg] : null,
    map: m ? [m.latitude, m.longitude, m.altitudeFt, m.headingDeg] : null,
    journey: f ? [f.latitude, f.longitude, f.altitudeFt, f.headingDeg] : null,
    samples: tracker?.tracks.get("${HEX}")?.samples.length ?? 0,
    feeds: [...(tracker?.tracks.get("${HEX}")?.listed.keys() ?? [])].sort(),
  });
}))`;

type Pose = [number, number, number, number];
type OneFrame = { sameTracker: boolean; dioramaAt: number; mapAt: number; journeyAt: number; diorama: Pose | null; map: Pose | null; journey: Pose | null; samples: number; feeds: string[] };

/** Metres between two [latitude, longitude]. */
const apart = (a: number[], b: number[]) => Math.hypot((a[0] - b[0]) * 111_195, (a[1] - b[1]) * 111_195 * Math.cos(a[0] * RAD));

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
      return { ...regionAircraft(t, age), registration: "N123DN", category: "A3", x: p.x, y: p.y, positionAge: age, source: "adsb_icao", squawk: "1200" };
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
    await poll(() => page.evaluate(`(() => { const j = ${JOURNEY}; return !!(j && j.fix() !== null); })()`) as Promise<boolean>, (ok) => ok, { timeout: 30_000, what: "the journey's first fix" });
    // A few seconds of the journey's own reads and the map's region reads.
    await page.waitForTimeout(12_000);
    const frames: OneFrame[] = [];
    for (let i = 0; i < 20; i++) {
      frames.push((await page.evaluate(ONE_FRAME)) as OneFrame);
      await page.waitForTimeout(150);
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
