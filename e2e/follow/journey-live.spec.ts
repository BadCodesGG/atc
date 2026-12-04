import type { Page } from "@playwright/test";
import { pressInMenu } from "../../scripts/lib/sheet.mjs";
import { poll, textNow } from "../support/app";
import { clearDioramaFollow, journeyAndFollow, type JourneyShown, journeyShown, selectOnMap } from "../support/fiber";
import { stubApi, stubFlightLookup } from "../support/stubs";
import { expect, test } from "../support/test";

/**
 * Ported from scripts/smoke-journey-live.mjs: the gate-to-gate journey under the conditions the live feed brings and
 * the recording does not. A flight followed from the map into the airport the page is already showing; a
 * transponder that goes quiet on the taxiway or at the gate; one quiet on the ground at its origin for good; and what
 * lets a journey go (the reader, never the camera's follow). Every check of the script is here, under its own name
 * (the expect.soft messages), with the script's waits and timeouts: each plays the recording in real time, minutes
 * of it. The page's journey and the Diorama's follow are read through support/fiber.ts.
 */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const SELECTED = "section[aria-label^='Selected flight']";

/** Once the Selected flight card's title says `callsign` (the first card in the page, as the script reads it). */
async function cardShows(page: Page, callsign: string, timeout: number): Promise<void> {
  await poll(() => textNow(page.locator(`${SELECTED} h2`)), (t) => t === callsign, { timeout, what: `the card to show ${callsign}` });
}

/**
 * JBU1897 (hex a37fb0) is in the fixture's sky 51 NM from Atlanta, and Atlanta is the airport the page opens on. It
 * is picked on the map and followed with no route known; the lookup then says it is bound for Atlanta, and its own
 * reads put it on final there. So the Diorama that takes the hand is the one that has been on show all along, which
 * no mount ever seeds with the followed flight.
 */
const HEX = "a37fb0";
const CALLSIGN = "JBU1897";
const place = (code: string, city: string, latitude: number, longitude: number) => ({ code, city, country: "US", latitude, longitude });
const ROUTE = { origin: place("MSY", "New Orleans", 29.9934, -90.258), destination: place("ATL", "Atlanta", 33.6367, -84.4281) };

test.describe("a journey handed into the airport already on show @gpu", () => {
  test("the half-revealed Diorama's card is the followed flight's, never another's", async ({ app, page, consoleProblems }) => {
    test.setTimeout(240_000);
    const t0 = Date.now() / 1000;
    await stubApi(page, `/api/hex/${HEX}`, (r) => {
      const now = Date.now() / 1000;
      // 6 NM out on final, closing at 150 kt.
      const aircraft = { id: HEX, callsign: CALLSIGN, typeCode: "A320", military: false, latitude: 33.64, longitude: -84.55 + (now - t0) * 0.00083, altitudeFt: 2100, onGround: false, groundSpeedKt: 150, trackDeg: 90, verticalRateFpm: -700 };
      return r.fulfill({ json: { hex: HEX, time: now, aircraft } });
    });
    await stubFlightLookup(page, CALLSIGN, { callsign: CALLSIGN, route: ROUTE });
    await stubApi(page, "/api/weather/atl", (r) => r.fulfill({ json: { station: "KATL", raw: "", wind: { directionDeg: 270, speedKt: 8, gustKt: null, variable: false, range: null } } }));
    await app.open("fixture=1", { hash: "#map=7/33.6/-84.4" });
    await app.waitForMap(60_000);
    // Selected with no route: the map keeps the recorded route it learns first for the flight, and this one has none,
    // as a flight first met on the map often has.
    await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
    await app.selectedCard.first().waitFor({ timeout: 15_000 }).catch(() => {});
    await app.follow();
    // From the first frame the Diorama shows (the hand's first half), until it has the flight in its own feed (it never
    // will here), its card is not another flight's.
    const seen: (string | null)[] = [];
    for (let i = 0; i < 100; i++) {
      const s = await journeyShown(page);
      if (s.stage === "map" && !s.onMap) seen.push(s.callsign);
      if (seen.length >= 20) break;
      // Measures time: the card is sampled every 150 ms through the hand, twenty samples on the map.
      await sleep(150);
    }
    const others = [...new Set(seen.filter((c) => c !== null && c !== CALLSIGN))];
    const name = "journey hand: with the diorama of its destination already on show, the half-revealed diorama's card is the followed flight's, never another's";
    expect.soft(seen.length, `${name} (samples with the diorama showing)`).toBeGreaterThan(0);
    expect.soft(others, `${name} (other flights' cards)`).toEqual([]);
    expect.soft(consoleProblems, "journey hand: console stays clean").toEqual([]);
  });
});

/**
 * The recording followed out of Atlanta with the transponder quiet three times, in seconds of the recording: 100 to
 * 240, from the taxiway out to the climb (the feeds list the last position for a minute, then lose it, and the flight
 * is back in the air); 2700 to 2830, taxiing in at Charlotte; and from 2862 for good, a metre or two short of the gate
 * it parks at 3 s later, creeping in at 2 kt, which the page is never told of.
 *
 * At Charlotte, while the flight is absent from the feed, the test also does what the reader never does but the page
 * does to itself: it switches the theme (which rebuilds the scene) and keeps clearing the Diorama's follow. With no
 * follow and the flight undrawn, the journey must still arrive on its own.
 */
const GAPS = "100:240,2700:2830,2862:";

test.describe("a transponder that goes quiet @gpu", () => {
  test("lost on the taxiway out, taxiing in and by the gate: the card and the journey hold, and it arrives", async ({ app, page, consoleProblems }) => {
    test.setTimeout(600_000);
    await app.open(`fixture=journey&flight=DAL1947&fixtureFrom=76&gap=${GAPS}`);
    await cardShows(page, "DAL1947", 120_000);
    await page.locator(SELECTED).getByRole("button", { name: "Follow this flight" }).last().click();
    const out: (string | null)[] = [];
    const home: (string | null)[] = [];
    let last: JourneyShown | null = null;
    const end = Date.now() + 360_000;
    let themed = false;
    let cleared = 0;
    while (Date.now() < end) {
      const s = await journeyShown(page);
      last = s;
      if (s.stage === "destination" && (s.lostMs ?? 0) > 5_000) {
        if (!themed) {
          themed = true;
          await pressInMenu(page, "Map style", "Dark");
        }
        cleared += await clearDioramaFollow(page);
      }
      // At Atlanta, from Follow to the hand to the map, and at Charlotte, from the hand into its Diorama to the end: the card is the flight's.
      if (s.stage === "origin") out.push(s.callsign);
      if (s.stage === "destination" || s.stage === "arrived") home.push(s.callsign);
      if (s.stage === "arrived" && s.selected?.includes("Arrived")) {
        // The chrome and the journey's panel each refresh four times a second, and a software GPU's frames are slow: let the card catch up.
        await page.locator(SELECTED).filter({ hasText: /At gate/ }).first().waitFor({ state: "attached", timeout: 10_000 }).catch(() => {});
        last = await journeyShown(page);
        break;
      }
      // Measures time: the journey is sampled every 150 ms, gate to gate.
      await sleep(150);
    }
    const missing = (samples: (string | null)[]) => samples.filter((c) => c !== "DAL1947").length;
    const outName = "journey gap: a flight the feed loses on the taxiway out keeps its card, and its journey, through the gap and the climb";
    expect.soft(out.length, `${outName} (samples)`).toBeGreaterThan(20);
    expect.soft(missing(out), `${outName} (samples without the flight's card)`).toBe(0);
    const homeName = "journey gap: a flight the feed loses while taxiing in keeps its card in the destination's diorama";
    expect.soft(home.length, `${homeName} (samples)`).toBeGreaterThan(20);
    expect.soft(missing(home), `${homeName} (samples without the flight's card)`).toBe(0);
    const arrivedName = "journey gap: a flight whose transponder goes quiet by its gate has arrived, and the card says so";
    expect.soft(last?.stage, `${arrivedName} (stage)`).toBe("arrived");
    expect.soft(last?.selected ?? "", `${arrivedName} (the card's arrival line)`).toMatch(/Arrived at (gate|stand) \S+\. Its transponder went quiet there\./);
    expect.soft(last?.selected ?? "", `${arrivedName} (the card's badge)`).toMatch(/At gate/);
    const rebuiltName = "journey gap: ... also with the scene rebuilt for a theme and the follow cleared while the flight is absent from the feed";
    expect.soft({ themed, followCleared: cleared > 0, stage: last?.stage }, `${rebuiltName} (follow cleared ${cleared} times)`).toEqual({ themed: true, followCleared: true, stage: "arrived" });
    expect.soft(consoleProblems, "journey gap: console stays clean").toEqual([]);
  });

  /**
   * A transponder that goes quiet on the taxiway out and is never heard again (the aircraft takes off unseen, as one
   * with its transponder off at the gate does). The flight cannot have left the airport's ground unseen, so the
   * journey waits for it past the five minutes it holds a flight lost in the air.
   */
  test("lost on the ground at its origin for good: waited for past the hold, with its journey and its card", async ({ app, page }) => {
    test.setTimeout(420_000);
    await app.open("fixture=journey&flight=DAL1947&fixtureFrom=76&gap=100:");
    await cardShows(page, "DAL1947", 120_000);
    await page.locator(SELECTED).getByRole("button", { name: "Follow this flight" }).last().click();
    const samples: JourneyShown[] = [];
    let past = 0;
    const end = Date.now() + 180_000;
    while (Date.now() < end && past < 20) {
      const s = await journeyShown(page);
      samples.push(s);
      // Lost for longer than the hold, on the feed's clock; then a few more samples.
      if ((s.lostMs ?? 0) > 330_000) past++;
      // Measures time: the journey is sampled every 200 ms through the loss and past the hold.
      await sleep(200);
    }
    const notHeld = samples.filter((s) => !(s.stage === "origin" && s.callsign === "DAL1947"));
    const name = "journey gap: a flight lost on the ground at its origin is waited for past the hold, with its journey and its card";
    expect.soft(past, `${name} (samples past the hold; lost for ${Math.round((samples.at(-1)?.lostMs ?? 0) / 1000)} s, stage ${samples.at(-1)?.stage})`).toBeGreaterThanOrEqual(20);
    expect.soft(notHeld.length, `${name} (of ${samples.length} samples, not held: ${[...new Set(notHeld.map((s) => `${s.stage}/${s.callsign}`))].join(", ")})`).toBe(0);
  });
});

/**
 * A journey ends when the reader lets go of it (Follow toggled off, another flight picked, the view slid; a tap on
 * empty ground only tucks the Sheet) or the flight arrives, never because the Diorama's follow stopped matching it.
 * The follow is cleared by things that are not the reader (a scene rebuilt for a theme, a Viewer remounted by a hand,
 * a frame with no fix). Followed out of Atlanta on the ground, with no transponder gap: the causes that are not the
 * reader's leave it running (and the follow comes back), the reader's end it.
 */
test.describe("a journey is let go only by the reader @gpu", () => {
  test("a cleared follow, a theme switch, a camera mode and a tap on the ground keep it; Follow off and a slide end it", async ({ app, page, consoleProblems }) => {
    test.setTimeout(420_000);
    // Played slowly (pace): on the ground the recording runs at 15 times real time, which would have the flight airborne before the checks are done.
    await app.open("fixture=journey&flight=DAL1947&fixtureFrom=76&pace=0.05");
    await cardShows(page, "DAL1947", 120_000);
    // The card's Follow toggle, in both its states: "Follow this flight", then "Stop following this flight".
    const card = page.locator(`${SELECTED} [data-follow]`).last();
    await card.click();
    await poll(() => journeyAndFollow(page), (s) => s.journey && s.follow, { timeout: 60_000, every: 200, what: "the journey and the Diorama's follow" });

    /** Samples the journey for `ms`; it is kept when every sample has it, on the ground at Atlanta, with the flight's own card. */
    const kept = async (ms: number) => {
      const end = Date.now() + ms;
      const stages: string[] = [];
      while (Date.now() < end) {
        const s = await journeyShown(page);
        stages.push(s.stage === "origin" && s.callsign === "DAL1947" ? "kept" : `${s.stage}/${s.callsign}`);
        // Measures time: the journey is sampled every 200 ms for the window `ms`.
        await sleep(200);
      }
      return { samples: stages.length, lost: [...new Set(stages.filter((s) => s !== "kept"))] };
    };
    const followed = (ms = 8_000) =>
      poll(() => journeyAndFollow(page), (s) => s.follow, { timeout: ms, every: 200 }).then(
        () => true,
        () => false,
      );
    const expectKept = (k: { samples: number; lost: string[] }, name: string) => {
      expect.soft(k.samples, `${name} (samples)`).toBeGreaterThan(0);
      expect.soft(k.lost, `${name} (samples without it)`).toEqual([]);
    };

    // 1. The follow cleared by something that is not the reader (a hand, a remount, a frame with no fix): the journey runs on and the follow comes back.
    await clearDioramaFollow(page);
    expectKept(await kept(3_000), "journey let go: a follow cleared by something that is not the reader leaves the journey running");
    expect.soft(await followed(), "journey let go: ... and the follow goes back on the journey's flight").toBe(true);

    // 2. A theme switch rebuilds the scene under the journey.
    await pressInMenu(page, "Map style", "Dark");
    await expect(app.main).toHaveAttribute("data-theme", "dark", { timeout: 10_000 });
    const themeName = "journey let go: a theme switch, which rebuilds the scene, leaves the journey running and followed";
    expectKept(await kept(4_000), themeName);
    expect.soft(await followed(), `${themeName} (followed)`).toBe(true);

    // 3. A camera mode in and out.
    const cameras = app.dioramaCameras;
    await cameras.getByRole("button", { name: "Drone", exact: true }).click();
    await expect(page.locator("[role='group'][aria-label='Camera'] button[aria-pressed='true']").first()).toHaveText("Drone", { timeout: 10_000 });
    const modeName = "journey let go: entering and leaving a camera mode leaves the journey running and followed";
    expectKept(await kept(3_000), `${modeName} (in Drone)`);
    await cameras.getByRole("button", { name: "Orbit", exact: true }).click();
    expectKept(await kept(3_000), `${modeName} (back in Orbit)`);
    expect.soft(await followed(), `${modeName} (followed)`).toBe(true);

    // 4. The reader lets go: Follow toggled off on the card.
    await card.click();
    const unfollowed = await poll(() => journeyAndFollow(page), (s) => !s.journey && !s.follow, { timeout: 8_000, every: 200 }).then(
      () => true,
      () => false,
    );
    expect.soft(unfollowed, "journey let go: Follow toggled off by the reader ends the journey").toBe(true);

    // 5. A click on empty ground, which is not letting go. Followed again first.
    await card.click();
    await poll(() => journeyAndFollow(page), (s) => s.journey && s.follow, { timeout: 30_000, every: 200, what: "the journey and the Diorama's follow again" });
    const ground = await page.evaluate(() => {
      const host = document.querySelector("[role='application']");
      if (!host) return null;
      const r = host.getBoundingClientRect();
      // Somewhere on the model's own element, clear of every control and panel over it, and away from the middle where the flight is held.
      for (const [fx, fy] of [
        [0.1, 0.7],
        [0.1, 0.5],
        [0.2, 0.8],
        [0.1, 0.3],
        [0.3, 0.85],
      ]) {
        const x = r.left + r.width * fx;
        const y = r.top + r.height * fy;
        if (host.contains(document.elementFromPoint(x, y))) return { x, y };
      }
      return null;
    });
    // A tap on empty ground tucks the Sheet and never drops a followed flight (the Sheet's ticket, a).
    if (ground) await page.mouse.click(ground.x, ground.y);
    const tapped = await kept(3_000);
    const groundName = "journey let go: a click on empty ground keeps the followed flight's journey";
    expect.soft(ground, `${groundName} (no clear ground on the model to click)`).not.toBeNull();
    expectKept(tapped, groundName);

    // 6. The reader lets go: the view slid (a drag on the ground).
    if (ground) {
      await page.mouse.move(ground.x, ground.y);
      await page.mouse.down();
      for (let i = 1; i <= 12; i++) await page.mouse.move(ground.x + i * 10, ground.y - i * 4);
      await page.mouse.up();
    }
    const slid =
      ground !== null &&
      (await poll(() => journeyAndFollow(page), (s) => !s.journey, { timeout: 8_000, every: 200 }).then(
        () => true,
        () => false,
      ));
    expect.soft(slid, `journey let go: the view slid by the reader ends the journey${ground ? "" : " (no clear ground on the model to drag)"}`).toBe(true);
    expect.soft(consoleProblems, "journey let go: console stays clean").toEqual([]);
  });
});
