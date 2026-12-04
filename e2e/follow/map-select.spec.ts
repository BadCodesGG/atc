import type { Page } from "@playwright/test";
import { type AppPage, poll } from "../support/app";
import { drawnAircraft, dropFromMapSky } from "../support/fiber";
import { stubApi } from "../support/stubs";
import { expect, test } from "../support/test";

/**
 * Ported from scripts/smoke-map-select.mjs: selecting a flight on the World map, on the frozen fixture. A click on
 * an aircraft opens its card, Escape and a click on empty map clear it, a flight that leaves the feed is said to
 * be lost with its last figures kept, Follow on the map's card starts the journey, a link reopens with the flight
 * selected, and the card clears the map's chrome at four sizes in light and dark.
 */

/** AAL972 (hex adacfd), the fixture's routed aircraft in the air: DFW to AUS, climbing out of Dallas-Fort Worth. */
const HEX = "adacfd";
const CALLSIGN = "AAL972";
const VIEW = "#map=7/32.3/-97.1";
const SIZES = [
  [1440, 900],
  [1280, 720],
  [390, 844],
  [800, 494],
] as const;
const PIC = "https://t.plnspttrs.net/00000/stub_280.svg";
const LINK = "https://www.planespotters.net/photo/1/stub-aircraft?utm_source=api";
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="280"><rect width="420" height="280" fill="#789"/></svg>';
/** The map's chrome the Sheet, with the card in it, must clear. */
const CHROME = {
  bar: "[data-top-bar]",
  search: "[data-open-search]",
  menu: "[data-open-menu]",
  zoom: "[role='group'][aria-label='Zoom']",
  credit: "p:has(> a[href='https://adsb.fi'])",
  attribution: ".maplibregl-ctrl-attrib",
};

type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Where the aircraft is drawn, in the page's pixels (where a click lands), or null before the map has drawn it. */
const where = async (page: Page): Promise<{ x: number; y: number } | null> => {
  const a = (await drawnAircraft(page)).find((x) => x.id === HEX);
  return a ? { x: a.x, y: a.y } : null;
};
const aircraftAt = (page: Page) => poll(() => where(page), (at) => at !== null, { timeout: 60_000, every: 500, what: `${CALLSIGN} drawn on the map` }) as Promise<{ x: number; y: number }>;

/** Within this, pixels, between two reads half a second apart, the aircraft and the Sheet are still. */
const STILL_PX = 1;

type Point = { x: number; y: number };

/**
 * Where the aircraft is drawn and where the Sheet stands, once `clear` holds of them and both hold still between two
 * reads: the map has eased to keep the selected flight clear of the card, and the Sheet has settled at its height.
 * When that never comes, the last read, for the assertion to say what it was.
 */
async function settled(page: Page, clear: (at: Point, box: Box) => boolean): Promise<{ at: Point | null; box: Box | null }> {
  const sheet = page.locator("[data-sheet]");
  let last: { at: Point; box: Box } | null = null;
  let latest: { at: Point | null; box: Box | null } = { at: null, box: null };
  return poll(
    async () => {
      const [at, box] = [await where(page), await sheet.boundingBox()];
      latest = { at, box };
      const now = at && box ? { at, box } : null;
      const held = !!now && !!last && Math.hypot(now.at.x - last.at.x, now.at.y - last.at.y) < STILL_PX && Math.abs(now.box.x - last.box.x) < STILL_PX && Math.abs(now.box.y - last.box.y) < STILL_PX && Math.abs(now.box.height - last.box.height) < STILL_PX && clear(now.at, now.box);
      last = now;
      return held ? now : null;
    },
    (v) => v !== null,
    { timeout: 15_000, every: 500, what: `${CALLSIGN} clear of the Sheet and both still after the map's ease` },
  ).then(
    (v): { at: Point | null; box: Box | null } => v!,
    () => latest,
  );
}

/** The photo route and its picture stubbed, then the page opened on the map. */
async function opened(app: AppPage, query: string): Promise<void> {
  await stubApi(app.page, `/api/photo/${HEX}`, (route) => route.fulfill({ json: { photo: { src: PIC, width: 420, height: 280, link: LINK, photographer: "Test Photographer" } } }));
  await app.page.route(PIC, (route) => route.fulfill({ body: SVG, contentType: "image/svg+xml", headers: { "access-control-allow-origin": "*" } }));
  await app.open(query, { hash: VIEW });
  await app.waitForMap();
}

test.describe("selecting a flight on the World map", () => {
  test("a click opens its card; Escape and a click on empty map clear it; a flight lost from the feed keeps its figures", async ({ app, page }) => {
    await opened(app, "fixture=1&photos=1");
    const card = app.selectedCard;
    const at = await aircraftAt(page);
    await expect(card, "no card before a click").toHaveCount(0);
    await page.mouse.click(at.x, at.y);
    await expect(card.locator("h2"), "a click on an aircraft opens its card, with the callsign").toHaveText(CALLSIGN, { timeout: 15_000 });
    await expect(card.locator("[data-route]"), "the card names its route from the route cache").toContainText("DFW");
    await expect(card.locator("[data-route]")).toContainText("AUS");
    await expect(card.locator("[data-note]"), "the card says the faint and dashed lines are estimates").toContainText("estimates");
    await expect(card.locator("[data-photo]"), "the card shows the aircraft's photo").toBeVisible({ timeout: 15_000 });
    await expect(card.locator("figcaption"), "credited").toContainText("Test Photographer");

    // Clear of the card: where it ends up after the map has eased.
    const clearOfCard = (now: Point, box: Box) => !(now.x > box.x - 20 && now.x < box.x + box.width + 20 && now.y > box.y - 20 && now.y < box.y + box.height + 20);
    const { at: now, box } = await settled(page, clearOfCard);
    expect(box && now && clearOfCard(now, box), `the aircraft stands clear of the card: ${JSON.stringify({ now, box })}`).toBe(true);

    await page.keyboard.press("Escape");
    await expect(card, "Escape clears the selection").toHaveCount(0, { timeout: 5_000 });
    const again = await aircraftAt(page);
    await page.mouse.click(again.x, again.y);
    await expect(card, "it can be selected again").toHaveCount(1, { timeout: 15_000 });
    await page.mouse.click(700, 760);
    await expect(card, "a click on empty map clears the selection").toHaveCount(0, { timeout: 5_000 });

    // Lost: taken out of the sky, the card keeps its figures and says so.
    const third = await aircraftAt(page);
    await page.mouse.click(third.x, third.y);
    await expect(card).toHaveCount(1, { timeout: 15_000 });
    // Its text as toHaveText reads it (textContent): innerText would put line breaks between the terms that toHaveText does not see.
    const speed = (await card.locator("dl").textContent()) ?? "";
    await dropFromMapSky(page, HEX);
    await expect(card.locator("[data-note]"), "a flight that leaves the feed is said to be lost, with when it was last seen").toHaveText(/^Not in the feed now\. Last seen \d\d:\d\d\.$/, { timeout: 10_000 });
    expect(speed, "the figures had a speed").toContain("kt");
    await expect(card.locator("dl"), "the lost card keeps its last figures").toHaveText(speed);
    await expect(card.getByRole("button", { name: "Follow this flight" }).first(), "the lost card cannot be followed").toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(card, "Escape clears a lost flight too").toHaveCount(0, { timeout: 5_000 });
  });

  test("Follow on the map's card starts the journey on the origin's Diorama, and Follow again lets it go", async ({ app, page }) => {
    // The flight's own reads: flying south out of Dallas-Fort Worth, climbing.
    const t0 = Date.now() / 1000;
    await stubApi(page, `/api/hex/${HEX}`, (route) => {
      const now = Date.now() / 1000;
      const aircraft = { id: HEX, callsign: CALLSIGN, typeCode: "A321", military: false, latitude: 32.88 - ((now - t0) * 85) / 111000, longitude: -97.06, altitudeFt: 4000 + (now - t0) * 30, onGround: false, groundSpeedKt: 165, trackDeg: 180, verticalRateFpm: 1800 };
      return route.fulfill({ json: { hex: HEX, time: now, aircraft } });
    });
    await opened(app, `fixture=1&flight=${CALLSIGN}`);
    const card = app.selectedCard;
    await expect(card.locator("h2")).toHaveText(CALLSIGN, { timeout: 60_000 });
    // The recorded routes load just after the map: Follow once the card shows this flight's.
    await expect(card.locator("[data-route]")).toBeVisible({ timeout: 30_000 });
    const follow = page.locator("[data-follow]").filter({ visible: true }).first();
    await follow.click();
    await expect(page.locator("[data-journey]"), "Follow starts the journey").toHaveCount(1, { timeout: 60_000 });
    await expect(page.locator(".atc-title"), "on the origin's Diorama").toContainText("DFW", { timeout: 60_000 });
    await expect(page.locator("[data-follow]").filter({ visible: true }).first(), "the followed flight is pressed on its card").toHaveAttribute("data-follow", "on");
    const panel = page.locator("[data-journey]");
    await expect(panel, "its panel names both ends").toContainText("DFW");
    await expect(panel).toContainText("AUS");
    await page.locator("[data-follow]").filter({ visible: true }).first().click();
    await expect(page.locator("[data-journey]"), "pressing Follow again lets the flight go").toHaveCount(0, { timeout: 5_000 });
  });

  for (const theme of ["light", "dark"] as const) {
    for (const [width, height] of SIZES) {
      test(`${width}x${height} ${theme}: a link with ?flight= reopens with it selected, the card clear of the map's chrome`, async ({ app, page }) => {
        await page.setViewportSize({ width, height });
        await opened(app, `fixture=1&flight=${CALLSIGN}${theme === "light" ? "" : `&theme=${theme}`}`);
        const card = app.selectedCard;
        await expect(card.locator("h2"), "a link with ?flight= reopens with that flight selected").toHaveText(CALLSIGN, { timeout: 60_000 });
        await expect.poll(() => page.url().includes("flight="), { message: "the flight is taken out of the address once it is selected", timeout: 10_000 }).toBe(false);
        const inViewNotUnder = (at: Point, cb: Box) => at.x > 0 && at.x < width && at.y > 0 && at.y < height && !(at.x > cb.x && at.x < cb.x + cb.width && at.y > cb.y && at.y < cb.y + cb.height);
        const { at, box: cb } = await settled(page, inViewNotUnder);
        expect(cb, "the Sheet is on screen").not.toBeNull();
        const clashes: string[] = [];
        for (const [name, sel] of Object.entries(CHROME)) {
          const loc = page.locator(sel).filter({ visible: true }).first();
          if (!(await loc.count())) continue;
          const b = await loc.boundingBox();
          if (b && overlaps(cb!, b)) clashes.push(name);
        }
        expect(clashes, "the card clears the map's chrome").toEqual([]);
        expect(!!at && inViewNotUnder(at, cb!), `the aircraft is in view and not under the card: ${JSON.stringify({ at, cb })}`).toBe(true);
      });
    }
  }
});
