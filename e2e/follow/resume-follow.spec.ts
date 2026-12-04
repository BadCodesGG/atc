import type { Page } from "@playwright/test";
import { poll, settled } from "../support/app";
import { watchConsole } from "../support/console";
import { drawnLonLat, mapState, selectOnMap } from "../support/fiber";
import { CALLSIGN, flatTerrainTiles, HEX, stubApi, stubFlightLookup } from "../support/stubs";
import { expect, test } from "../support/test";
import { expectFramed } from "./en-route-camera-framing";

/**
 * Ported from scripts/smoke-resume-follow.mjs (issue #24, CONTEXT.md): a flight followed on the World map in Chase,
 * then the page reloaded, follows it again in Chase with the Journey card; a share link made then, opened fresh in a
 * browser context of its own, does the same; and a link whose flight is gone from the feed says so in the notice strip
 * and opens on the map where it was, following nothing.
 *
 * Every check of the script is here, under its own name. The console checks keep the script's rule as it was plus the
 * suite's: an error or a warning counts (support/console.ts), but "Failed to load resource" (the gone flight's lookup
 * is a stubbed 404) does not, as the script let it through; so the fixture's own clean-console check is off here.
 * Added beyond the script: the Chase framing (en-route-camera-framing.ts) after the reload and on the fresh reader.
 */

const GONE = "ZZZ9999";
const JOURNEY_CARD = "section[aria-label^='Followed flight']";
const VIEWPORT = { width: 1440, height: 900 };

/** The script's console rule: what support/console.ts counts, but for a resource that failed to load (a stubbed 404). */
const counted = (problems: string[]) => problems.filter((p) => !/Failed to load resource/.test(p));

/**
 * Answers the followed flight's hex reads (cruising west from `at()`), its lookup (at `at()`, where the map draws it),
 * the gone flight's lookup (404, not airborne) and the terrain tiles (scripts/smoke-resume-follow.mjs answerFlight).
 */
async function answerFlight(page: Page, at: () => { latitude: number; longitude: number }): Promise<void> {
  await flatTerrainTiles(page);
  const t0 = Date.now() / 1000;
  const where = () => ({ latitude: at().latitude, longitude: at().longitude - (Date.now() / 1000 - t0) * 0.0021 });
  await stubApi(page, `/api/hex/${HEX}`, (r) => {
    const now = Date.now() / 1000;
    const aircraft = { id: HEX, callsign: CALLSIGN, typeCode: "A320", military: false, ...where(), altitudeFt: 11000, onGround: false, groundSpeedKt: 420, trackDeg: 270, verticalRateFpm: 800 };
    return r.fulfill({ json: { hex: HEX, time: now, aircraft } });
  });
  // The lookup a Resume makes: where the flight is now, with no route, so the journey stays on the map.
  await stubFlightLookup(page, CALLSIGN, () => ({ hex: HEX, callsign: CALLSIGN, registration: null, typeCode: "A320", ...at(), altitudeFt: 11000, groundSpeedKt: 420, route: null }));
  await stubFlightLookup(page, GONE, null);
}

/** Whether the page follows the flight in `camera` with its Journey card up, within `timeout` (the script's resumedIn). */
const resumedIn = (page: Page, camera: string, timeout: number): Promise<boolean> =>
  poll(
    async () => ({ camera: (await mapState(page))?.camera ?? null, card: await page.locator(JOURNEY_CARD).count() }),
    (s) => s.camera === camera && s.card > 0,
    { timeout, what: `following in ${camera} with the Journey card` },
  ).then(
    () => true,
    () => false,
  );

test.describe("the Resume: a followed flight comes back after a reload and from a share link @gpu", () => {
  test.use({ cleanConsole: false, viewport: VIEWPORT });

  test("a flight followed in Chase is followed again in Chase after a reload, and from its share link opened fresh", async ({ app, page, browser, consoleProblems }) => {
    test.setTimeout(600_000);
    // The lookup answers with where the fixture draws the flight: known only once the map draws it, so answered then.
    let at = { latitude: 33.7, longitude: -85.4 };
    await answerFlight(page, () => at);
    await app.open("fixture=1", { hash: "#map=7/33.6/-84.4" });
    await app.waitForMap();
    await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
    const drawn = await drawnLonLat(page, HEX);
    if (drawn) at = { latitude: drawn[1], longitude: drawn[0] };
    await expect(app.selectedCard).toBeVisible({ timeout: 15_000 });
    await app.follow();
    const group = app.enRouteCameras;
    await expect(group).toBeVisible({ timeout: 30_000 });
    await group.getByRole("button", { name: "Chase", exact: true }).click();
    const chased = await resumedIn(page, "chase", 30_000);
    expect.soft(chased, `resume: a flight followed on the map goes into Chase (${JSON.stringify(await mapState(page))})`).toBe(true);

    // The address is written at most every ADDRESS_MS: wait for it to name the camera.
    await poll(async () => new URL(page.url()), (u) => u.searchParams.get("follow") === "chase" && /^#map=/.test(u.hash), { timeout: 10_000, what: "the address to name Chase" }).catch(() => {});
    const address = new URL(page.url());
    const pitch = Number(address.hash.split("/")[4] ?? 0);
    expect
      .soft(
        { flight: address.searchParams.get("flight"), follow: address.searchParams.get("follow"), hash: /^#map=/.test(address.hash), flatShot: pitch <= 78 },
        `resume: the address names the followed flight and its camera, with the Journey's flat shot (pitch at most 78) (${address.href})`,
      )
      .toEqual({ flight: CALLSIGN, follow: "chase", hash: true, flatShot: true });

    await page.reload();
    await app.waitForMap();
    const reloaded = await resumedIn(page, "chase", 90_000);
    const afterReload = await mapState(page);
    expect.soft({ reloaded, pressed: afterReload?.pressed }, `resume: a reload follows the flight again, in Chase, with the Journey card (${JSON.stringify(afterReload)})`).toEqual({ reloaded: true, pressed: "Chase" });
    await expect.soft(page.locator(JOURNEY_CARD).first(), "resume: the card is the followed flight's").toHaveAttribute("aria-label", new RegExp(CALLSIGN), { timeout: 5_000 });
    await expectFramed(page, "chase", "resume after a reload");

    await page.getByRole("button", { name: "Share this view" }).click();
    const link = await page
      .locator("section[aria-label='Share this view']")
      .getByLabel("Link to this view")
      .inputValue({ timeout: 10_000 })
      .catch(() => null);
    await page.keyboard.press("Escape");
    const shared = link ? new URL(link) : null;
    expect
      .soft(
        { flight: shared?.searchParams.get("flight") ?? null, follow: shared?.searchParams.get("follow") ?? null, hash: !!shared && /^#map=/.test(shared.hash) },
        `resume: the share link carries the followed flight and its camera (${link ?? "no link"})`,
      )
      .toEqual({ flight: CALLSIGN, follow: "chase", hash: true });
    expect.soft(counted(consoleProblems), "resume: console stays clean through the follow and the reload").toEqual([]);

    // Fresh: a browser context of its own, as a reader the link was sent to; the link opened as given (no fps=hold added).
    expect(link, "resume: the share view gives a link to open fresh").not.toBeNull();
    // The first reader's page goes first, as the script closed its context: left riding in Chase it keeps the software
    // GL busy, and the fresh page, slowed past the Resume's wait for the flight to be drawn, says it could not be shown.
    await page.close();
    const fresh = await browser.newContext({ viewport: VIEWPORT });
    try {
      const reader = await fresh.newPage();
      const readerProblems = watchConsole(reader);
      await answerFlight(reader, () => at);
      await reader.goto(link!);
      await reader.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
      const opened = await resumedIn(reader, "chase", 90_000);
      const state = await mapState(reader);
      expect.soft({ opened, pressed: state?.pressed }, `resume: the share link, opened fresh, follows the flight in Chase with the Journey card (${JSON.stringify(state)})`).toEqual({ opened: true, pressed: "Chase" });
      await expectFramed(reader, "chase", "resume from the share link");
      expect.soft(counted(readerProblems), "resume: console stays clean opening the share link").toEqual([]);
    } finally {
      await fresh.close();
    }
  });
});

test.describe("the Resume of a flight gone from the feed", () => {
  test.use({ cleanConsole: false, viewport: VIEWPORT });

  test("says so in the notice strip and opens on the map where it was, following nothing", async ({ app, page, consoleProblems }) => {
    await answerFlight(page, () => ({ latitude: 33.7, longitude: -85.4 }));
    await app.open(`fixture=1&flight=${GONE}&follow=chase`, { hash: "#map=9/33.7/-85.4" });
    await app.waitForMap();
    const notice = await page
      .locator("[data-notice]")
      .filter({ hasText: "no longer on the feed" })
      .innerText({ timeout: 30_000 })
      .catch(() => "");
    expect.soft({ names: notice.includes(GONE), says: notice.includes("no longer on the feed") }, `resume: a followed flight gone from the feed is said so in the notice strip (${notice || "no notice"})`).toEqual({ names: true, says: true });
    // The address lets go of the follow once the lookup has said the flight is gone; then the chrome is at rest.
    await poll(async () => new URL(page.url()), (u) => !u.searchParams.has("follow") && !u.searchParams.has("flight"), { timeout: 10_000, what: "the address to let go of the follow" }).catch(() => {});
    await settled(page);
    const state = await mapState(page);
    const address = new URL(page.url());
    // MapState's centre is [longitude, latitude].
    const [lon, lat] = state?.centre ?? [NaN, NaN];
    expect
      .soft(
        {
          camera: state?.camera ?? null,
          cards: await page.locator(JOURNEY_CARD).count(),
          whereItWas: Math.abs(lat - 33.7) < 0.05 && Math.abs(lon + 85.4) < 0.05,
          follow: address.searchParams.has("follow"),
          flight: address.searchParams.has("flight"),
        },
        `resume: it opens on the map where the flight was, following nothing, and the address lets go of the follow (${JSON.stringify({ centre: [lat, lon], address: address.href })})`,
      )
      .toEqual({ camera: "map", cards: 0, whereItWas: true, follow: false, flight: false });
    expect.soft(counted(consoleProblems), "resume: console stays clean for a flight gone").toEqual([]);
  });
});
