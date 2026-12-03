import type { Page } from "@playwright/test";
import { sweep } from "../../scripts/lib/sizes.mjs";
import { poll } from "../support/app";
import { expect, test } from "../support/test";
import { GLOBE, openMenu, pageErrors, searchFor, waitForTraffic } from "./chrome";

/**
 * The chrome on the real feed (live lane): invariants only, whatever is in the sky. Search for a callsign the map is
 * drawing finds it or says it is not airborne; the menu's toggles work; the layout fits at a phone's size and a
 * desktop's; and the console stays clean (the fixture's rule) wherever no lookup can 404.
 */

/**
 * A callsign the World map is drawing now, in view: read from what the filters read of the aircraft in view, since
 * the drawn features carry no callsign (only a label, at label zoom).
 */
async function airborneCallsign(page: Page): Promise<string> {
  await waitForTraffic(page, 90_000);
  const callsign = (await poll(
    () => page.evaluate(`(() => { const g = ${GLOBE}; const s = g.subjectsInView.find((x) => /^[A-Z]{3}\\d{1,4}[A-Z]?$/.test(String(x.callsign || "").trim())); return s ? String(s.callsign).trim() : ""; })()`) as Promise<string>,
    (c) => c !== "",
    { timeout: 30_000, what: "an airliner with a callsign in view" },
  ).catch(() => null)) as string | null;
  expect(callsign, "the map draws an airliner with a callsign").not.toBeNull();
  return callsign!;
}

test.describe("the chrome on the live feed @live", () => {
  test.describe("search", () => {
    // A flight that has landed since it was read answers 404, which the browser logs: page errors only here.
    test.use({ cleanConsole: false, viewport: { width: 1440, height: 900 } });
    test("a callsign the map draws is found, or said not to be airborne", async ({ app, page }) => {
      const errors = pageErrors(page);
      await app.open("", { hash: "#map=6/33.6/-84.4" });
      await app.waitForMap(90_000);
      const callsign = await airborneCallsign(page);
      await searchFor(page, callsign);
      await expect(page.locator("section[aria-label='Search'] [role='status']"), `search for ${callsign}`).toHaveText(new RegExp(`^([1-9]\\d* results?|${callsign} is not airborne right now\\.)$`), { timeout: 20_000 });
      expect(errors).toEqual([]);
    });
  });

  test.describe("the menu", () => {
    test.use({ viewport: { width: 1440, height: 900 } });
    test("map style and the filters work on the real feed", async ({ app, page }) => {
      await app.open("");
      await app.waitForDiorama(90_000);
      await openMenu(page);
      const menu = page.locator("section[aria-label='Menu']");
      await menu.getByRole("group", { name: "Map style" }).getByRole("button", { name: "Dark", exact: true }).click();
      await expect(app.main).toHaveAttribute("data-theme", "dark");
      await menu.locator("button[aria-label^='Filters']").click();
      await expect(page.locator("section[aria-label='Filters'] p[aria-live]"), "the filters count the aircraft read").toHaveText(/^[\d,]+ aircraft$/, { timeout: 30_000 });
    });
  });

  for (const [name, viewport, phone] of [["390x844", { width: 390, height: 844 }, true], ["1440x900", { width: 1440, height: 900 }, false]] as const) {
    test.describe(`the layout at ${name}`, () => {
      test.use({ viewport, isMobile: phone, hasTouch: phone });
      test("every control on screen and 44 px, on the airport and on the World map", async ({ app, page }) => {
        await app.open("");
        await app.waitForDiorama(90_000);
        expect.soft(await page.evaluate(sweep, true), "the airport").toEqual([]);
        // A #map= added to the same address is a hash change, which loads nothing: the World map is opened afresh.
        await page.goto("about:blank");
        await app.open("", { hash: "#map=7/33.6/-84.4" });
        await app.waitForMap(90_000);
        expect.soft(await page.evaluate(sweep, true), "the World map").toEqual([]);
      });
    });
  }
});
