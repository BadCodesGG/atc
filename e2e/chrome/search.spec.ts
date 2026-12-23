import type { Page } from "@playwright/test";
import { selectOnMap } from "../support/fiber";
import { CALLSIGN, HEX, stubApi, stubEnRouteFlight, stubFlightLookup } from "../support/stubs";
import { expect, test } from "../support/test";
import { CARD, FOLLOW, pageErrors, searchFor } from "./chrome";

/** How long digits typed in search are watched for switching the camera (a camera key acts within a frame), ms. */
const NO_SWITCH_MS = 1_500;

/**
 * Search (J3): flights, gates and airports at the airport on show, its messages when nothing matches, a flight
 * elsewhere looked up on the feed (found, not airborne, the lookup failing), Enter and Shift+Enter, and digits typed
 * into it never switching a Journey's camera.
 */

const status = (page: Page) => page.locator("section[aria-label='Search'] [role='status']");
const options = (page: Page) => page.locator("#atc-search-list [role='option']");

/**
 * The reader's own Graphics choice of Low, for the specs of search alone: on High, software GL holds the page some two
 * seconds a frame while the machine is busy, and an answer that takes two frames misses its five seconds.
 */
const onLowGraphics = (page: Page) => page.addInitScript(() => localStorage.setItem("atc-graphics", "low"));

test.describe("search at the airport", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test.beforeEach(({ page }) => onLowGraphics(page));

  test("an airline finds its flights, counted, and the arrows and Enter select one", async ({ app, page }) => {
    await app.open("fixture=1", { hold: false });
    await app.waitForDiorama();
    await searchFor(page, "DAL");
    await expect(options(page).first(), "DAL finds results").toBeVisible({ timeout: 5_000 });
    const n = await options(page).count();
    await expect(status(page), "the status counts the results").toHaveText(`${n} ${n === 1 ? "result" : "results"}`);
    // DAL is an airport too (Dallas Love Field): the first flight's row is the one with Follow on it.
    const texts = await options(page).allInnerTexts();
    const at = texts.findIndex((t) => /\bFollow\b/.test(t));
    expect(at, `DAL finds flights: ${JSON.stringify(texts.slice(0, 4))}`).toBeGreaterThanOrEqual(0);
    const first = (await options(page).nth(at).locator("span.truncate").first().innerText()).split(/\s/)[0];
    for (let i = 0; i < at; i++) await page.keyboard.press("ArrowDown");
    await expect(options(page).nth(at), "the arrows move the active row").toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(page.locator(`${CARD} h2`).first(), "Enter selects the first result").toHaveText(first, { timeout: 10_000 });
    await expect(page.locator("#atc-search"), "and search closes").toHaveCount(0);
  });

  test("Shift+Enter selects a flight and follows it", async ({ app, page }) => {
    await app.open("fixture=1", { hold: false });
    await app.waitForDiorama();
    await searchFor(page, "DAL524");
    await options(page).first().waitFor({ timeout: 15_000 });
    await page.keyboard.press("Shift+Enter");
    await expect(page.locator(FOLLOW).first(), "Shift+Enter follows the flight").toHaveAttribute("data-follow", "on", { timeout: 15_000 });
  });

  test("a word that matches nothing says so at this airport", async ({ app, page }) => {
    await app.open("fixture=1", { hold: false });
    await app.waitForDiorama();
    await searchFor(page, "qqqq");
    await expect(status(page), "nothing matches: it says so, at ATL, with what to try").toHaveText(`No match at ATL for "qqqq". Try a callsign, airline, gate or airport.`, { timeout: 5_000 });
    await expect(options(page)).toHaveCount(0);
  });

  test("a gate at the airport on show, and another airport by its code, are found", async ({ app, page }) => {
    await app.open("fixture=1", { hold: false });
    await app.waitForDiorama();
    await searchFor(page, "gate a1");
    await expect(page.locator("#atc-search-list").getByRole("option", { name: "Gate A1", exact: true }),`"gate a1" finds ATL's gate A1`).toBeVisible({ timeout: 10_000 });
    await searchFor(page, "DFW");
    await expect(page.locator("#atc-search-list").getByRole("group", { name: "Airports" }).getByRole("option", { name: /\bDFW\b/ }).first(),"DFW finds Dallas-Fort Worth among the airports").toBeVisible({ timeout: 10_000 });
  });
});

test.describe("search for a flight elsewhere", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test.beforeEach(({ page }) => onLowGraphics(page));
  /** A callsign that is not in the fixture's sky, so search asks the feed. */
  const FAR = "UAL9999";

  test("found far from any airport: a Flight elsewhere row that follows it on the map", async ({ app, page }) => {
    await stubFlightLookup(page, FAR, { hex: "a1b2c3", callsign: FAR, registration: "N12345", typeCode: "B738", latitude: 38.5, longitude: -99.5, altitudeFt: 36_000, groundSpeedKt: 450, route: null });
    await app.open("fixture=1", { hold: false });
    await app.waitForDiorama();
    await searchFor(page, FAR);
    const group = page.getByRole("group", { name: "Flight elsewhere" });
    await expect(group, "the feed's flight is offered under Flight elsewhere").toBeVisible({ timeout: 10_000 });
    await expect(group.getByRole("option"), "its row names it, how high, and what choosing it does").toContainText([new RegExp(`${FAR}[\\s\\S]*36,000 ft[\\s\\S]*Follow on map`)]);
    await expect(status(page)).toHaveText("1 result");
  });

  test.describe("with failed lookups", () => {
    // A 404 and a 500 are what this checks; the browser logs each as a failed load, so the console is held to page errors here.
    test.use({ cleanConsole: false });

    test("not airborne, said so", async ({ app, page }) => {
      const errors = pageErrors(page);
      await stubFlightLookup(page, FAR, null);
      await app.open("fixture=1", { hold: false });
      await app.waitForDiorama();
      await searchFor(page, FAR);
      await expect(status(page), "a 404 from the feed: the flight is not airborne").toHaveText(`${FAR} is not airborne right now.`, { timeout: 10_000 });
      await expect(page.locator("section[aria-label='Search'] p").getByText(`${FAR} is not airborne right now.`), "the reader sees it too").toBeVisible();
      expect(errors).toEqual([]);
    });

    test("the lookup failing, said so with what to do", async ({ app, page }) => {
      const errors = pageErrors(page);
      await stubApi(page, `/api/flight/${FAR}`, (r) => r.fulfill({ status: 503, json: { error: "upstream" } }));
      await app.open("fixture=1", { hold: false });
      await app.waitForDiorama();
      await searchFor(page, FAR);
      await expect(status(page), "an upstream failure: try again").toHaveText(`Could not look up ${FAR}. Try again in a moment.`, { timeout: 10_000 });
      expect(errors).toEqual([]);
    });
  });
});

test.describe("search during a Journey @gpu", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("digits typed into search never switch the camera; outside it they do", async ({ app, page }) => {
    await stubEnRouteFlight(page);
    await app.open("fixture=1", { hash: "#map=7/33.6/-84.4" });
    await app.waitForMap();
    await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
    await app.follow();
    await app.enRouteCameras.waitFor({ timeout: 30_000 });
    await app.waitForMapState((s) => s.camera === "map", { what: "the Journey on Map" });
    await page.locator("[data-open-search]").click();
    await page.locator("#atc-search").pressSequentially("2345");
    // Measures time: a camera key acts within a frame, so nothing switching over 1.5 s is the check.
    await page.waitForTimeout(NO_SWITCH_MS);
    expect((await app.map())?.camera, "digits typed in search leave the camera on Map").toBe("map");
    await expect(page.locator("#atc-search"), "and are typed into the box").toHaveValue("2345");
    await page.keyboard.press("Escape");
    await page.locator("#atc-search").waitFor({ state: "detached" });
    await page.keyboard.press("2");
    await app.waitForMapState((s) => s.camera === "chase", { timeout: 20_000, what: "2 outside search: Chase" });
    expect((await app.map())?.pressed, "the card shows Chase pressed").toBe("Chase");
  });
});
