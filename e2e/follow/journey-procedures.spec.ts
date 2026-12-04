import type { Page } from "@playwright/test";
import { type AppPage, poll, textNow } from "../support/app";
import { journeyApproachEnd, type JourneySample, journeySample, mapHasRoute, selectOnMap, setMapRoute } from "../support/fiber";
import { stubApi, stubFlightLookup, stubFlyingHex } from "../support/stubs";
import { expect, test } from "../support/test";

/**
 * Ported from scripts/smoke-journey-procedures.mjs: the published procedures in the gate-to-gate journey and the
 * journey panel's "from" code. On `?fixture=journey` (a recorded Atlanta to Charlotte flight) the map draws the SID
 * the flight likely flew, then the estimate to the approach of the runway it is likely landing on and the approach
 * itself, and the Journey card cites each as the flight card does; a destination that is not built, or no route,
 * draws no approach; and a flight followed from the World map shows the route's origin code, or none. Every check of
 * the script is here under its own name (the expect.soft messages), with its waits and timeouts.
 *
 * Re-staged for the route fit (src/lib/route-fit.ts): a route must fit what the aircraft is doing. The script set
 * GSP to Austin, and learned Austin to Dallas-Fort Worth, on AAL972 climbing out of Dallas-Fort Worth, which neither
 * leg fits, so the page now rightly shows no route there. The GSP case follows AAL935 instead, a fixture aircraft
 * cruising toward Austin on that leg; the late case follows FFT2632, a fixture aircraft descending into Dallas-Fort
 * Worth (on the Austin leg, arriving at its destination, the built airport nearest it). Their stubbed reads fly on
 * from where the fixture has them, so the map's pick and the journey's reads agree. Each asserts first that the
 * route is shown (on the card, or on the journey once learned), so a red there says the staging was rejected, not
 * that the feature broke.
 */


type LonLat = [number, number];
const CLT: LonLat = [-80.9431, 35.2144];
const GSP: LonLat = [-82.2189, 34.8957];
const AUS: LonLat = [-97.6699, 30.1945];
const km = ([ax, ay]: LonLat, [bx, by]: LonLat) => Math.hypot((ax - bx) * 111.32 * Math.cos((ay * Math.PI) / 180), (ay - by) * 110.57);

const APPROACH = /^Likely approach: .*, from FAA CIFP cycle \d{4}$/;
const CLIMB_OUT = /^Likely climb-out: \S+ departure, from FAA CIFP cycle \d{4}$/;

/**
 * Nautical miles to go as the card says it: the Landing line's statute miles along the line drawn ahead (none when it
 * says landing soon), else the straight "NM to go" a card with no Landing line shows; NaN with neither.
 */
function cardToGoNm(text: string): number {
  if (/Landing soon at/.test(text)) return 0;
  const mi = /([\d,]+) mi to go/.exec(text);
  if (mi) return Number(mi[1].replace(/,/g, "")) / 1.150779;
  return Number(/([\d,]+) NM to go/.exec(text)?.[1].replace(/,/g, "") ?? NaN);
}

/**
 * How long the page may show nothing new before a run gives up on it. The recording plays by the page's own clock,
 * which moves at most 0.1 s for each time the page reads it (src/lib/journey-source.ts), so a busy machine stretches
 * the minute or so it takes the flight to climb out of Atlanta by however slow the page's frames get: no wall-clock
 * limit can be right for both. What does not stretch is whether it is moving at all.
 */
const STALL_MS = 90_000;
/** The most a run may take in all, a backstop for a page that keeps changing without getting anywhere. */
const CAP_MS = 20 * 60_000;
/** How long the Atlanta card has to show the flight, and a pressed Follow to start its journey. */
const CARD_MS = 120_000;
const JOURNEY_MS = 30_000;
/** A test's own limit: the card's wait, three presses of Follow, the run's cap, and the page's load. */
const TEST_MS = CARD_MS * 2 + JOURNEY_MS * 6 + CAP_MS + 120_000;

interface Run {
  samples: JourneySample[];
  /** Where the run stopped, null when it ran its course. */
  stuck: string | null;
}

/**
 * Opens the journey fixture, follows the flight out of Atlanta, and samples it on the map until `done` says enough,
 * or it lands. A run waits for the page to move on rather than for a time, and when it cannot go on says where it
 * stopped in `stuck` (null when it ran its course), so a check never fails on "0 samples" alone.
 */
async function fly(app: AppPage, page: Page, query: string, done: (s: JourneySample, samples: JourneySample[]) => boolean, { cardMs = CARD_MS, stallMs = STALL_MS } = {}): Promise<Run> {
  const samples: JourneySample[] = [];
  try {
    await app.open(query);
    const card = page.locator("section[aria-label^='Selected flight']");
    // Never on another flight's card: Follow there starts no journey, and the run would wait for a map that is not coming.
    const shown = () => textNow(card.locator("h2"));
    await poll(shown, (t) => t === "DAL1947", { timeout: cardMs }).catch(() => {});
    const first = await shown();
    if (first !== "DAL1947") return { samples, stuck: `the card never showed DAL1947 in ${cardMs / 1000} s (it shows ${first ?? "no flight"})` };
    // Follow starts a journey for a flight with no route only once it is leaving (on its takeoff roll): a taxiing
    // flight could be coming in. A page that loads quickly shows it still taxiing, so wait for that.
    await card.filter({ hasText: /Departing/ }).first().waitFor({ state: "attached", timeout: cardMs }).catch(() => {});
    // The press starts the journey only while the card says the flight is leaving; if the page has not caught up, it is pressed again.
    const follow = card.getByRole("button", { name: "Follow this flight" }).last();
    let started = false;
    for (let attempt = 1; attempt <= 3 && !started; attempt++) {
      if ((await follow.getAttribute("aria-pressed")) === "true") await follow.click({ timeout: JOURNEY_MS });
      await follow.click({ timeout: JOURNEY_MS });
      started = await page.locator("[data-journey]").first().waitFor({ state: "attached", timeout: JOURNEY_MS }).then(
        () => true,
        () => false,
      );
    }
    if (!started) return { samples, stuck: `Follow was pressed three times and no journey started (the card says: ${(await card.first().innerText().catch(() => "")).replace(/\s+/g, " ")})` };
    const begun = Date.now();
    let moved = Date.now();
    let seen = "";
    let onMapOnce = false;
    let stuck: string | null = null;
    await poll(
      async () => {
        const s = await journeySample(page);
        if (s.onMap) onMapOnce = true;
        if (s.onMap) samples.push(s);
        // Over: it has come down onto the destination's Diorama, or the caller has what it came for.
        if ((onMapOnce && !s.onMap) || done(s, samples)) return true;
        const now = Date.now();
        if (s.sig !== seen) {
          seen = s.sig;
          moved = now;
        }
        if (now - moved > stallMs) stuck = `the page showed nothing new for ${stallMs / 1000} s ${onMapOnce ? "on the map" : "before the flight reached the map"} (${s.sig.slice(0, 160)})`;
        else if (now - begun > CAP_MS) stuck = `still going after ${CAP_MS / 60_000} minutes ${onMapOnce ? "on the map" : "without reaching the map"} (${s.sig.slice(0, 160)})`;
        return stuck !== null;
      },
      (over) => over,
      { timeout: CAP_MS + 60_000, every: 300, what: "the journey to end or stall" },
    );
    return { samples, stuck };
  } catch (error) {
    return { samples, stuck: String(error).split("\n")[0] };
  }
}

/** The run's own check: it got to the map and was sampled there, or says where it stopped. */
function reached(name: string, run: Run): void {
  const check = `journey procedures: ${name}: the flight reached the map and was sampled`;
  expect.soft(run.stuck, `${check} (where it stopped)`).toBeNull();
  expect.soft(run.samples.length, `${check} (samples)`).toBeGreaterThan(0);
}

test.describe("the journey's published procedures @gpu", () => {
  // The recorded flight to Charlotte, a built destination: the SID while it is ahead, the approach all the way.
  test("to Charlotte: the SID, then the approach to the likely runway, each cited alone", async ({ app, page, consoleProblems }) => {
    test.setTimeout(TEST_MS);
    const run = await fly(app, page, "fixture=journey&flight=DAL1947&fixtureFrom=150", () => false);
    const { samples } = run;
    reached("Charlotte", run);
    const climb = samples.filter((s) => s.climbOut);
    const approach = samples.filter((s) => s.approach);

    const sidName = "journey procedures: the map draws the SID the flight likely flew, and the card cites it alone";
    expect.soft(climb.length, `${sidName} (samples with the SID drawn)`).toBeGreaterThan(0);
    expect.soft(climb.filter((s) => !(s.lines.length === 1 && CLIMB_OUT.test(s.lines[0]))).map((s) => s.lines.join(" | ")), `${sidName} (samples citing anything else)`).toEqual([]);

    const cruise = samples.findIndex((s) => /Cruising/.test(s.card));
    const droppedName = "journey procedures: once the aircraft is past the SID's last point it is dropped from the map and the card";
    expect.soft(cruise, `${droppedName} (the sample it cruises at, of ${samples.length})`).toBeGreaterThan(0);
    expect.soft(cruise > 0 ? samples.slice(cruise).filter((s) => s.climbOut || s.lines.some((l) => /climb-out/.test(l))).length : -1, `${droppedName} (samples from cruise on with the SID)`).toBe(0);

    const after = approach.filter((s) => !s.climbOut);
    const approachName = "journey procedures: once the SID is behind, the card cites the approach to the likely runway as the flight card does";
    expect.soft(after.length, `${approachName} (samples)`).toBeGreaterThan(0);
    expect.soft(after.filter((s) => !(s.lines.length === 1 && APPROACH.test(s.lines[0]))).map((s) => s.lines.join(" | ")), `${approachName} (samples citing anything else)`).toEqual([]);

    const s = approach.find((a) => /Descending/.test(a.card)) ?? approach.at(-1);
    const endsName = "journey procedures: the approach ends at Charlotte";
    expect.soft(s, `${endsName} (a sample with the approach)`).toBeTruthy();
    if (s?.approach) expect.soft(km(s.approach.at(-1)!, CLT), `${endsName} (km from the field)`).toBeLessThan(4);

    // The estimate never runs beside the published line: it ends where the approach begins, or, with the aircraft on the approach, it is gone and the approach runs on from the aircraft.
    const same = (a: LonLat, b: LonLat) => a[0] === b[0] && a[1] === b[1];
    const stray = approach.filter((a) => (a.left?.length ? !same(a.left.at(-1)!, a.approach![0]) : !a.aircraft || !same(a.aircraft, a.approach![0])));
    const strayName = "journey procedures: the dashed estimate ends where the approach begins, or the approach runs on from the aircraft with none";
    expect.soft(approach.length, `${strayName} (samples)`).toBeGreaterThan(0);
    expect.soft(stray.length, `${strayName} (of ${approach.length} samples; ${JSON.stringify(stray[0]?.left?.at(-1))} vs ${JSON.stringify(stray[0]?.approach?.[0])})`).toBe(0);
    expect.soft(consoleProblems, "journey procedures: no console errors on the way").toEqual([]);
  });

  // On a phone the card takes the top of the map and the controls the foot: the aircraft and the approach's end both stay in the band between.
  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 } });
    test("the aircraft and the approach's end both stay in the strip of map between the top bar and the Sheet", async ({ app, page }) => {
      test.setTimeout(TEST_MS);
      const run = await fly(app, page, "fixture=journey&flight=DAL1947&fixtureFrom=150", (s) => !!s.screen && cardToGoNm(s.card) <= 8);
      reached("on a phone", run);
      const s = run.samples.at(-1)?.screen ?? null;
      const name = "journey procedures: on a phone the aircraft and the approach's end are both in the strip of map between the top bar and the Sheet";
      expect.soft(s, `${name} (the last sample has the approach on screen)`).not.toBeNull();
      if (s) {
        const inside = (p: { x: number; y: number }) => p.x > s.strip.left && p.x < s.strip.right && p.y > s.strip.top && p.y < s.strip.bottom;
        expect.soft({ aircraft: inside(s.aircraft), end: inside(s.end) }, `${name} (${JSON.stringify({ aircraft: s.aircraft, end: s.end, strip: s.strip })})`).toEqual({ aircraft: true, end: true });
      }
    });
  });

  // A destination that is not built, and no route at all: the straight estimate as before, no approach, nothing extra on the card.
  for (const route of ["unbuilt", "none"] as const) {
    test(`${route} destination: no approach is drawn or cited`, async ({ app, page }) => {
      test.setTimeout(TEST_MS);
      const run = await fly(app, page, `fixture=journey&flight=DAL1947&fixtureFrom=150&route=${route}`, (s) => /Cruising/.test(s.card));
      const { samples } = run;
      reached(`${route} destination`, run);
      const name = `journey procedures: ${route} destination: no approach is drawn or cited`;
      expect.soft(samples.length, `${name} (samples)`).toBeGreaterThan(0);
      expect.soft(samples.filter((s) => s.approach || s.lines.some((l) => /approach/.test(l))).length, `${name} (samples with an approach)`).toBe(0);
      if (route === "unbuilt") {
        const s = samples.find((x) => /Cruising/.test(x.card));
        const straight = "journey procedures: unbuilt destination: the estimate runs straight on to it";
        expect.soft(s?.left?.length, `${straight} (${JSON.stringify(s?.left)})`).toBe(2);
        if (s?.left?.length === 2) expect.soft(km(s.left[1], GSP), `${straight} (km from Greenville)`).toBeLessThan(0.1);
      }
    });
  }
});

const place = (code: string, city: string, latitude: number, longitude: number) => ({ code, city, country: "US", latitude, longitude });

/**
 * The fixture's sky round Dallas-Fort Worth (src/lib/__fixtures__/adsblol_region_dfw.json), each aircraft in it once:
 * - AAL972 (hex adacfd), the one aircraft with a recorded route that is in the air: Dallas-Fort Worth to Austin,
 *   climbing out of Dallas-Fort Worth.
 * - AAL935 (hex ad3997), cruising at 28,875 ft 160 km north-east of Austin on a track of 222 degrees, toward it: on
 *   the GSP to Austin leg (src/lib/route-fit.ts), and no built airport's arrival or departure. The built airport
 *   nearest it that is not Austin is Dallas Love Field (San Antonio once it has flown on five minutes).
 * - FFT2632 (hex a9ab87), descending through 11,925 ft 95 km north-west of Dallas-Fort Worth, toward it: arriving at
 *   Dallas-Fort Worth, its nearest built airport, and so on the Austin to Dallas-Fort Worth leg.
 */
const AAL972 = { hex: "adacfd", callsign: "AAL972" };
const AAL935 = { hex: "ad3997", callsign: "AAL935" };
const FFT2632 = { hex: "a9ab87", callsign: "FFT2632" };
const VIEW = "#map=7/32.3/-97.1";

/** The panel's codes: what it says the flight set out from, and where it is bound. */
const panelTo = (page: Page) => page.locator("[data-journey] > p:first-child > span:last-child").first();

/** Austin's wind from the north. */
const stubAustinWind = (page: Page) => stubApi(page, "/api/weather/aus", (r) => r.fulfill({ json: { station: "KAUS", raw: "", wind: { directionDeg: 350, speedKt: 12, gustKt: null, variable: false, range: null } } }));

/**
 * Opens the fixture over Dallas-Fort Worth, waits for the recorded routes, sets the map's route for `flight` (or
 * forgets it), picks the flight on the map, and asserts that its card shows it.
 */
async function pickOnMap(app: AppPage, page: Page, flight: { hex: string; callsign: string }, route: Record<string, unknown> | null): Promise<void> {
  await app.open("fixture=1", { hash: VIEW });
  await app.waitForMap(60_000);
  // The recorded routes load just after the map, and the map keeps the first it learns: wait for them, then set the case's before the flight is picked.
  await poll(() => mapHasRoute(page, AAL972.callsign), (has) => has, { timeout: 30_000, what: "the recorded routes" }).catch(() => {});
  await setMapRoute(page, flight.callsign, route);
  await selectOnMap(page, flight.hex, route ? {} : { forgetRoute: flight.callsign });
  await expect(app.selectedCard.locator("h2"), `staging: the map's card shows ${flight.callsign}`).toHaveText(flight.callsign, { timeout: 15_000 });
}

/**
 * Follows the picked flight, asserts the journey is bound for `to` (the staging: the route it has, or none with
 * "?"), and reads the panel and, where the card has one, its Landing line, together.
 */
async function followAndRead(app: AppPage, page: Page, { learned, to, staging }: { learned: string | null; to: string; staging: string }): Promise<{ panel: string; landing: string }> {
  await app.follow();
  await page.locator("[data-journey]").first().waitFor({ timeout: 60_000 }).catch(() => {});
  if (learned) await poll(async () => (await textNow(page.locator("[data-journey]"))) ?? "", (t) => t.startsWith(learned), { timeout: 30_000 }).catch(() => {});
  await expect(panelTo(page), staging).toHaveText(to, { timeout: 10_000 });
  // The flight may be on the Journey card on the map or on the flight card in a Diorama, which has no Landing line.
  // With a Landing line the distance to go is on it, not in the panel; with none, the panel says it.
  return page.evaluate(() => {
    const text = (el: Element | null | undefined) => (el ? (el as HTMLElement).innerText.replace(/\s+/g, " ") : "");
    const journey = document.querySelector("[data-journey]");
    return { panel: text(journey), landing: text(journey?.closest("section")?.querySelector("[data-landing]")) };
  });
}

/** A flight picked on the World map and followed: its panel's "from" is the route's origin, whether or not that is one of the 67. */
test.describe("the journey panel's \"from\" on a flight followed from the World map @gpu", () => {
  // The script read no console here, and two cases answer the flight lookup with a stubbed 404, which Chrome reports
  // as "Failed to load resource": the fixture's clean-console check is off for these (as in resume-follow.spec.ts).
  test.use({ cleanConsole: false });

  test("an origin that is not built: the panel's \"from\" is GSP, and the approach follows Austin's wind", async ({ app, page }) => {
    test.setTimeout(240_000);
    // Re-staged: AAL935 cruising toward Austin on the GSP leg, its reads as the fixture has it, flown on.
    await stubFlyingHex(page, { hex: AAL935.hex, callsign: AAL935.callsign, typeCode: "B738", latitude: 31.375076, longitude: -96.769194, altitudeFt: 28_875, groundSpeedKt: 437, trackDeg: 222.4, verticalRateFpm: -2688 });
    await stubAustinWind(page);
    await stubFlightLookup(page, AAL935.callsign, null);
    await pickOnMap(app, page, AAL935, { origin: place("GSP", "Greenville", 34.8957, -82.2189), destination: place("AUS", "Austin", 30.1945, -97.6699) });
    // Staging: the card shows the route, so the route fits the aircraft (else the page says the route is unknown).
    await expect(app.selectedCard.locator("[data-route]"), "staging: the map's card shows GSP to AUS for AAL935 (the route fits it)").toHaveText(/GSP[\s\S]*AUS/, { timeout: 15_000 });
    const { panel } = await followAndRead(app, page, { learned: null, to: "AUS", staging: "staging: the journey has the route and is bound for AUS" });
    const name = 'journey from: a flight followed from the map with an origin that is not built: the panel\'s "from" is GSP, not the nearest built airport';
    expect.soft(panel, name).toMatch(/^GSP /);
    expect.soft(panel, `${name} (not DFW)`).not.toContain("DFW");
    // Re-staged: Dallas Love Field, or San Antonio once it has flown on, is this flight's nearest built airport, the stand-in the panel must not show.
    expect.soft(panel, `${name} (not DAL, the nearest built airport here)`).not.toContain("DAL");
    expect.soft(panel, `${name} (not SAT, the nearest built airport farther on)`).not.toContain("SAT");
    // The wind at Austin is from the north, so its approach is to the south end of the runways: the line ends 1.7 km south of the field.
    const ends = await poll(() => journeyApproachEnd(page), (e) => e !== null, { timeout: 30_000, every: 300 }).catch(() => null);
    const windName = "journey procedures: a map-started flight to a built airport follows the approach into the destination's wind";
    expect.soft(ends, `${windName} (an approach is drawn)`).not.toBeNull();
    if (ends) {
      expect.soft(km(ends, AUS), `${windName} (km from Austin: ${JSON.stringify(ends)})`).toBeLessThan(4);
      expect.soft(ends[1], `${windName} (south of the field: ${JSON.stringify(ends)})`).toBeLessThan(AUS[1] - 0.01);
    }
  });

  test("no route known: the panel's \"from\" is ?", async ({ app, page }) => {
    test.setTimeout(240_000);
    const t0 = Date.now() / 1000;
    await stubApi(page, `/api/hex/${AAL972.hex}`, (r) => {
      const now = Date.now() / 1000;
      const aircraft = { id: AAL972.hex, callsign: AAL972.callsign, typeCode: "A321", military: false, latitude: 32.88 - ((now - t0) * 85) / 111000, longitude: -97.06, altitudeFt: 4000 + (now - t0) * 30, onGround: false, groundSpeedKt: 165, trackDeg: 180, verticalRateFpm: 1800 };
      return r.fulfill({ json: { hex: AAL972.hex, time: now, aircraft } });
    });
    // Austin's wind from the north, and no lookup that could name a route.
    await stubAustinWind(page);
    await stubFlightLookup(page, AAL972.callsign, null);
    await pickOnMap(app, page, AAL972, null);
    // Staging: no route on the card (it shows AAL972, pickOnMap asserted), and none on the journey.
    await expect(app.selectedCard.locator("[data-route]"), "staging: the map's card shows no route for AAL972").toHaveCount(0);
    const { panel } = await followAndRead(app, page, { learned: null, to: "?", staging: "staging: the journey has no route, bound for ?" });
    const name = 'journey from: a flight followed from the map with no route known: the panel\'s "from" is ?, not the nearest built airport';
    expect.soft(panel, name).toMatch(/^\? /);
    expect.soft(panel, `${name} (not DFW)`).not.toContain("DFW");
  });

  test("a route learned after the pick, its destination the nearest built airport: \"from\" is AUS, and progress is measured from it", async ({ app, page }) => {
    test.setTimeout(240_000);
    // Re-staged: no route is known at the pick, and the lookup learns Austin to Dallas-Fort Worth a moment after. The
    // journey judges it against the flight's own reads, so the flight is FFT2632, descending into Dallas-Fort Worth
    // (its nearest built airport, the stand-in at the pick, then the route's destination), its reads as the fixture
    // has it, flown on.
    await stubFlyingHex(page, { hex: FFT2632.hex, callsign: FFT2632.callsign, typeCode: "A321", latitude: 33.196587, longitude: -97.986388, altitudeFt: 11_925, groundSpeedKt: 345, trackDeg: 124.2, verticalRateFpm: -1664 });
    await stubAustinWind(page);
    const late = { origin: place("AUS", "Austin", 30.1945, -97.6699), destination: place("DFW", "Dallas-Fort Worth", 32.8968, -97.038) };
    await stubFlightLookup(page, FFT2632.callsign, { callsign: FFT2632.callsign, route: late });
    await pickOnMap(app, page, FFT2632, null);
    await expect(app.selectedCard.locator("[data-route]"), "staging: the map's card shows no route for FFT2632 at the pick").toHaveCount(0);
    // Staging: the journey took the learned route (it fits the flight's reads), so it is bound for DFW.
    const { panel, landing } = await followAndRead(app, page, { learned: late.origin.code, to: "DFW", staging: "staging: the journey took the learned route and is bound for DFW" });
    expect.soft(panel, 'journey from: a flight followed from the map with a route learned after the pick, its destination the nearest built airport: the panel\'s "from" is AUS, not the nearest built airport').toMatch(/^AUS /);
    // Measured from Austin, where the route says it set out: about 185 NM flown and some 50 to go, not the same distance from Dallas-Fort Worth twice.
    const flown = Number(/([\d,]+) NM flown/.exec(panel)?.[1].replace(/,/g, ""));
    const toGo = cardToGoNm(`${panel} ${landing}`);
    const name = "journey progress: a flight whose route is learned after the map pick is measured from the route's origin, not from the nearest built airport";
    const said = `${panel}${landing ? ` | ${landing}` : ""}`;
    expect.soft(flown, `${name} (NM flown: ${said})`).toBeGreaterThan(100);
    expect.soft(flown, `${name} (flown beyond to go + 50, ${toGo} to go: ${said})`).toBeGreaterThan(toGo + 50);
  });
});
