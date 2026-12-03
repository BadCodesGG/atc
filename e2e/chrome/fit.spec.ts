import type { Page } from "@playwright/test";
import { STATE } from "../../scripts/lib/en-route.mjs";
import { sweep, THEMES } from "../../scripts/lib/sizes.mjs";
import { selectOnMap } from "../support/fiber";
import { CALLSIGN, HEX, stubEnRouteFlight } from "../support/stubs";
import { expect, test } from "../support/test";
import { CARD, closeMenu, FOLLOW, GLOBE, noRadar, openMenu, pageErrors, press, ROWS, searchFor, sleep, waitForTruthy } from "./chrome";

/**
 * Criterion k of the Sheet (J19): no control off the screen, under another or smaller than 44 px (scripts/lib/sizes.mjs
 * sweep) at every size the Sheet is laid out for, portrait phones from 320 to 440, short landscape windows, tablets and
 * desktops, in all three Themes, and in each state the page has: the airport, the World map, a card, a flight followed
 * flat and in a 3D camera, search, the menu and a replay. And a tall docked window, where the Diorama once stood its
 * camera at NaN. The page throws nothing at any size (the console fixture holds it to more). Ported from
 * scripts/smoke-fit.mjs.
 */

/** Every size criterion k names: portrait phones, then the short landscape windows, tablets and desktops the Sheet docks on. */
const SIZES = [
  ...[320, 344, 375, 390, 430, 440].map((width) => ({ width, height: 844 })),
  { width: 956, height: 440 },
  { width: 667, height: 375 },
  { width: 768, height: 1024 },
  { width: 820, height: 1180 },
  { width: 1280, height: 800 },
  { width: 1920, height: 1080 },
];
const START = SIZES[3];

/** At each size, what the sweep finds: with nothing open over the page (`closed`) each control is also what a tap at its middle finds. */
async function across(page: Page, closed: boolean): Promise<string[]> {
  const found: string[] = [];
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await sleep(250);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    // A height or a panel on its way there is judged where it comes to rest.
    await waitForTruthy(page, `document.querySelector("[data-sheet]")?.dataset.moving === undefined`, 10_000).catch(() => {});
    for (const f of await page.evaluate(sweep, closed)) found.push(`${size.width}x${size.height}: ${f}`);
  }
  return found;
}

const judge = async (page: Page, what: string, closed = true) => {
  const found = await across(page, closed);
  expect.soft(found.slice(0, 5), `${what}: at ${SIZES.length} sizes no control is off the screen, under another or under 44 px${found.length > 5 ? ` (and ${found.length - 5} more)` : ""}`).toEqual([]);
};

test.use({ viewport: START });

test.describe("a tall window with the Sheet docked", () => {
  // The Diorama once fitted the whole field into the narrow strip beside the Sheet, which stood its camera past the
  // far plane, at NaN: every frame threw, and Follow on the World map never started there (820x1180).
  for (const size of [SIZES.find((s) => s.width === 820)!, SIZES.find((s) => s.width === 768)!]) {
    test(`${size.width}x${size.height}: Follow on the World map starts, and nothing throws`, async ({ app, page }) => {
      await page.setViewportSize(size);
      const errors = pageErrors(page);
      await noRadar(page);
      await stubEnRouteFlight(page);
      await app.open("fixture=1&fps=hold", { hash: "#map=7/33.6/-84.4" });
      await app.waitForMap();
      await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
      await page.locator(CARD).waitFor({ timeout: 15_000 });
      await press(page, `${FOLLOW}[data-follow='off']`);
      await expect.soft(page.getByRole("group", { name: "En-route camera" }), "Follow on the World map starts with the Sheet docked beside a narrow strip (the En-route cameras show)").toBeAttached({ timeout: 30_000 });
      expect.soft(errors, "the page threw nothing (a Diorama camera at NaN throws every frame)").toEqual([]);
    });
  }
});

for (const theme of THEMES) {
  const themed = theme === "light" ? "" : `&theme=${theme}`;
  test.describe(`fit, ${theme}`, () => {
    test("the airport, search, the menu, a replay, a card and a flight followed in its Diorama", async ({ app, page }) => {
      test.setTimeout(600_000);
      const errors = pageErrors(page);
      await noRadar(page);
      await app.open(`fixture=1&fps=hold${themed}`);
      await page.locator("#movements-rows li").first().waitFor({ state: "attached", timeout: 60_000 });
      await sleep(1000);
      await judge(page, "airport");
      await searchFor(page, "DAL");
      await sleep(400);
      await judge(page, "search", false);
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await openMenu(page);
      await judge(page, "menu", false);
      await closeMenu(page);
      await page.getByRole("button", { name: "10x", exact: true }).first().evaluate((el: HTMLElement) => el.click());
      await sleep(600);
      await judge(page, "replay");
      await page.locator("button:has([data-live])").first().evaluate((el: HTMLElement) => el.click());
      await page.setViewportSize(START);
      await page.locator(ROWS).first().evaluate((el: HTMLElement) => el.click());
      await page.locator(CARD).waitFor({ timeout: 30_000 });
      await sleep(600);
      await judge(page, "card");
      await press(page, `${FOLLOW}[data-follow='off']`);
      // In its own airport's Diorama a followed flight keeps its card (the Journey's card is the map's), its Follow on.
      await page.locator(`${FOLLOW}[data-follow='on']`).waitFor({ timeout: 30_000 });
      await sleep(600);
      await judge(page, "following in the Diorama");
      expect.soft(errors, "the airport's page threw nothing at any size").toEqual([]);
    });

    test("the World map, a card on it, a flight followed flat and in Chase", async ({ app, page }) => {
      test.setTimeout(600_000);
      const errors = pageErrors(page);
      await noRadar(page);
      await stubEnRouteFlight(page);
      await app.open(`fixture=1&fps=hold${themed}`, { hash: "#map=7/33.6/-84.4" });
      await app.waitForMap();
      await waitForTruthy(page, `!!${GLOBE} && ${GLOBE}.drawn.length > 0`, 60_000);
      await sleep(1000);
      await judge(page, "World map");
      await page.setViewportSize(START);
      await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
      await page.locator(CARD).waitFor({ timeout: 15_000 });
      await judge(page, "a card on the World map");
      await page.setViewportSize(START);
      await press(page, `${FOLLOW}[data-follow='off']`);
      const cameras = page.getByRole("group", { name: "En-route camera" });
      await cameras.waitFor({ state: "attached", timeout: 30_000 });
      await sleep(1000);
      await judge(page, "following on the World map");
      await page.setViewportSize(START);
      await cameras.getByRole("button", { name: "Chase", exact: true }).evaluate((el: HTMLElement) => el.click());
      await waitForTruthy(page, `(() => { const s = ${STATE}; return s && s.camera === "chase" && s.drawn > 2; })()`, 60_000);
      await judge(page, "following in Chase");
      expect.soft(errors, "the World map's page threw nothing at any size").toEqual([]);
    });
  });
}
