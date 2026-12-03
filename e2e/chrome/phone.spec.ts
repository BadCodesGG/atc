import type { Page } from "@playwright/test";
import { HEIGHT, setSize, SIZES, sweep, THEMES } from "../support/layout-sweep";
import { selectOnMap } from "../support/fiber";
import { CALLSIGN, HEX, stubEnRouteFlight } from "../support/stubs";
import { expect, test } from "../support/test";
import { CARD, closeMenu, GLOBE, HANDLE, heightIs, noRadar, openMenu, PHONE, press, pressInMenu, ROWS, searchFor, settled, sheetTo, waitForTruthy } from "./chrome";

/**
 * Phones (J19): every control inside the screen from 280 px up and with the root font size enlarged, at each height of
 * the Sheet and with each part open; the text inputs at the 16 px an iPhone browser asks for before it stops zooming
 * the page in on them; the World map at rest while the Diorama covers it; and the map's canvas capped at 2x. Ported
 * from scripts/smoke-phone.mjs (its sizes and sweep are support/layout-sweep.ts).
 */

const AIRPORTS = "button[aria-label$='change airport']";
const SHARE = "button[aria-label='Share this view']";
const TABS = ["pulse", "board", "movements"].map((tab) => `#column-tab-${tab}`);
/** Where the World map opens to follow the en-route flight in the fixture's sky (support/stubs.ts). */
const JOURNEY_AT = "#map=7/33.6/-84.4";

/** Everything off the screen at this size: at each height of the Sheet, with each of its tabs, the picker, share, the menu and search open, and (in the Diorama) with a flight's card. */
async function sweepOpen(page: Page, surface: string): Promise<string[]> {
  const found: string[] = [];
  const look = async (what: string, closed = false) => found.push(...(await page.evaluate(sweep, closed)).map((f) => `${what}: ${f}`));
  // What folds inside it: the filters' whole lists, the movements' every row.
  const unfold = async (what: string) => {
    const folds = page.locator("button[aria-expanded='false'] >> visible=true").filter({ hasText: /^(Show|See) |more$/ });
    for (let i = await folds.count(); i > 0; i--) await folds.first().evaluate((el: HTMLElement) => el.click());
    await settled(page);
    await look(`${what}, unfolded`);
  };
  const heights = async (what: string) => {
    for (const height of ["tucked", "half", "full"]) {
      await sheetTo(page, height);
      await look(`${what} ${height}`, true);
    }
  };
  await heights(surface);
  if (surface === "diorama")
    for (const tab of TABS) {
      await press(page, tab);
      await settled(page);
      if ((await page.locator(tab).getAttribute("aria-selected")) !== "true") found.push(`${tab}: did not open`);
      await look(tab);
      await unfold(tab);
    }
  for (const [what, selector] of [["share", SHARE], ["airports", AIRPORTS]]) {
    await press(page, selector);
    await settled(page);
    if ((await page.locator(selector).first().getAttribute("aria-expanded")) !== "true") found.push(`${what}: did not open`);
    await look(what);
    await press(page, selector);
    await settled(page);
  }
  await openMenu(page);
  await press(page, "button[aria-label^='Filters']");
  await settled(page);
  await look("the menu, its filters open");
  await unfold("the menu, its filters open");
  await closeMenu(page);
  await searchFor(page, "DAL");
  await page.locator("#atc-search-list [role='option']").first().waitFor({ state: "visible", timeout: 5_000 }).catch(() => found.push("search: no results"));
  await look("search");
  await press(page, "section[aria-label='Search'] button[aria-label='Close']");
  if (surface === "diorama") {
    await press(page, ROWS);
    await page.locator(CARD).waitFor({ timeout: 10_000 }).catch(() => found.push("card: did not open"));
    await heightIs(page, "half");
    await heights("card");
    await press(page, `${CARD} button[aria-label='Close']`);
    await page.locator(CARD).waitFor({ state: "detached", timeout: 10_000 }).catch(() => found.push("card: did not close"));
  }
  await sheetTo(page, "tucked");
  return found;
}

/** Selects the en-route flight on the map and waits for its card's Follow. */
async function selectFlight(page: Page) {
  await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
  // The Diorama's own card is on the page as well, hidden while the map leads.
  const follow = page.locator(`${CARD} button[aria-label='Follow this flight'] >> visible=true`).first();
  await follow.waitFor({ timeout: 20_000 });
  return follow;
}

/** Selects the flight and follows it: the Journey's card, its cameras offered. */
async function startJourney(page: Page) {
  const follow = await selectFlight(page);
  await follow.evaluate((el: HTMLElement) => el.click());
  await page.getByRole("group", { name: "En-route camera" }).waitFor({ timeout: 30_000 });
}

const report = (found: string[]) => found.slice(0, 6);

test.use({ ...PHONE, viewport: { width: 390, height: HEIGHT } });

for (const theme of THEMES) {
  const themed = theme === "light" ? "" : `&theme=${theme}`;
  test.describe(`phone layout, ${theme}`, () => {
    const surfaces: [string, string, string, string][] = [
      ["diorama", `fixture=1${themed}`, "", HANDLE],
      ["map", `fixture=1${themed}`, "#map=8.5/33.6/-85.4", "main[data-on-map]"],
      ["flight", `fixture=1${themed}`, JOURNEY_AT, "main[data-on-map]"],
      ["journey", `fixture=1${themed}`, JOURNEY_AT, "main[data-on-map]"],
    ];
    for (const [surface, query, hash, ready] of surfaces) {
      test(`${surface}: every control on screen at every size, at each height and with each part open, and 44 px`, async ({ app, page }) => {
        test.setTimeout(900_000);
        // The radar's frames come from a third party: with none, the notice strip says it is unavailable, and that is laid out.
        await noRadar(page);
        if (surface === "flight" || surface === "journey") await stubEnRouteFlight(page);
        await app.open(query, { hash, hold: false });
        await page.locator(ready).first().waitFor({ timeout: 90_000 });
        await settled(page, 30_000);
        if (surface === "flight") await selectFlight(page);
        else if (surface === "journey") await startJourney(page);
        else if (surface === "map") {
          await openMenu(page);
          await press(page, "[data-radar] button");
          await closeMenu(page);
        }
        for (const size of SIZES) {
          await setSize(page, size);
          const found = await sweepOpen(page, surface);
          expect.soft(report(found), `${surface} ${theme} ${size.width} at ${size.percent}%: every control is on screen, at each height and with each part open, and 44 px (${found.length})`).toEqual([]);
        }
      });
    }

    // A late feed and one that is gone: the labels the time bar's LIVE button is widest with.
    for (const feed of ["stale", "offline"]) {
      test(`diorama, feed ${feed}: every control on screen at every size`, async ({ app, page }) => {
        test.setTimeout(300_000);
        await app.open(`fixture=1&feed=${feed}${themed}`, { hold: false });
        await page.locator(`[data-live='${feed}']`).first().waitFor({ state: "attached", timeout: 60_000 });
        await sheetTo(page, "full");
        const found: string[] = [];
        for (const size of SIZES) {
          await setSize(page, size);
          found.push(...(await page.evaluate(sweep, true)).map((f) => `${size.width} at ${size.percent}%: ${f}`));
        }
        expect(report(found), `diorama ${theme}, feed ${feed}: every control is on screen at every size (${found.length})`).toEqual([]);
      });
    }
  });
}

/** The text inputs and selects on show and their computed size, with search, the airport list and then the share panel open. */
async function inputSizes(page: Page): Promise<[string, number][]> {
  const read = () => page.evaluate(() => [...document.querySelectorAll<HTMLInputElement | HTMLSelectElement>("main input:not([type='range']), main select")].filter((el) => el.checkVisibility()).map((el): [string, number] => [("placeholder" in el && el.placeholder) || el.id, parseFloat(getComputedStyle(el).fontSize)]));
  const all: [string, number][] = [];
  const add = async () => all.push(...(await read()).filter(([name]) => !all.some(([n]) => n === name)));
  await press(page, "[data-open-search]");
  await add();
  await press(page, "section[aria-label='Search'] button[aria-label='Close']");
  await sheetTo(page, "half");
  for (const opener of [AIRPORTS, SHARE]) {
    await press(page, opener);
    await settled(page);
    await add();
    await press(page, opener);
  }
  return all;
}

test.describe("text inputs at 16 px", () => {
  for (const [name, viewport] of [
    ["390x844", { width: 390, height: 844 }],
    ["820x1180", { width: 820, height: 1180 }],
    ["1279x800", { width: 1279, height: 800 }], // the last width below xl
    ["844x390", { width: 844, height: 390 }],
  ] as const) {
    test.describe(name, () => {
      test.use({ viewport });
      test(`${name}: every text input and select is 16 px or more, so an iPhone does not zoom in on it`, async ({ app, page }) => {
        await app.open("fixture=1", { hold: false });
        await page.locator(HANDLE).waitFor({ state: "attached", timeout: 60_000 });
        const all = await inputSizes(page);
        expect(all.length === 3 && all.every(([, px]) => px >= 16), `${JSON.stringify(all)}`).toBe(true);
      });
    });
  }

  test("the World map at 390x844: every text input and select is 16 px or more", async ({ app, page }) => {
    await app.open("fixture=1", { hash: "#map=8.5/33.6/-85.4", hold: false });
    await app.waitForMap();
    const all = await inputSizes(page);
    expect(all.length >= 3 && all.every(([, px]) => px >= 16), `${JSON.stringify(all)}`).toBe(true);
  });

  test.describe("1440x900", () => {
    test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });
    test("1440x900: the search, the airport list's box and the share link are 16 px as on a phone", async ({ app, page }) => {
      await app.open("fixture=1", { hold: false });
      await page.locator(ROWS).first().waitFor({ timeout: 60_000 });
      const all = await inputSizes(page);
      expect(all.map(([, px]) => px), JSON.stringify(all)).toEqual([16, 16, 16]);
    });
  });
});

/** An init script that counts the draw calls on the World map's canvas, whichever call makes them. */
const COUNT_DRAWS = () => {
  const w = window as unknown as { __mapDraws: number };
  w.__mapDraws = 0;
  const proto = WebGL2RenderingContext.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
  for (const call of ["drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced", "drawRangeElements"]) {
    const own = proto[call];
    proto[call] = function (this: WebGL2RenderingContext, ...args: unknown[]) {
      if ((this.canvas as HTMLCanvasElement).classList?.contains("maplibregl-canvas")) w.__mapDraws++;
      return own.apply(this, args);
    };
  }
};

/** Draws on the map's canvas, and the page's frames, over `ms`. */
const drawsOver = (page: Page, ms: number) =>
  page.evaluate(
    (time) =>
      new Promise<{ draws: number; frames: number }>((done) => {
        const w = window as unknown as { __mapDraws: number };
        const from = w.__mapDraws;
        const start = performance.now();
        let frames = 0;
        const step = (now: number) => (now - start > time ? done({ draws: w.__mapDraws - from, frames }) : (frames++, requestAnimationFrame(step)));
        requestAnimationFrame(step);
      }),
    ms,
  );

/** The first 2 s with no draw in them, or the last 2 s looked at: the map's tiles load, and fade in, first. */
async function quiet(page: Page, ms = 60_000) {
  const end = Date.now() + ms;
  for (;;) {
    const seen = await drawsOver(page, 2000);
    if (seen.draws === 0 || Date.now() > end) return seen;
  }
}

const opacity = (page: Page, layer = "airports", property = "circle-opacity") => page.evaluate(`${GLOBE}.map.getPaintProperty(${JSON.stringify(layer)}, ${JSON.stringify(property)})`);
/** What the Handover fades, as the map's style has it: the traffic, the airports, their labels, the trails and the risen buildings. */
const faded = (page: Page) =>
  page.evaluate(`(() => { const m = ${GLOBE}.map; const at = (l, p) => { const v = m.getPaintProperty(l, p); return Array.isArray(v) ? v[1] : v; }; return [at("aircraft", "icon-opacity"), at("airports", "circle-opacity"), at("airport-labels", "text-opacity"), at("trails-cruise", "line-opacity"), m.getPaintProperty("buildings-3d", "fill-extrusion-opacity")]; })()`);
const HIDDEN = [0, 0, 0, 0, 0.92];

test.describe("the World map at rest under the Diorama", () => {
  test("it draws nothing while covered, catches up once shown, and rests again", async ({ app, page }) => {
    test.setTimeout(600_000);
    await page.addInitScript(COUNT_DRAWS);
    await app.open("fixture=1", { hold: false });
    await page.locator(ROWS).first().waitFor({ state: "attached", timeout: 60_000 });
    await waitForTruthy(page, `!!${GLOBE} && !!${GLOBE}.map.getLayer("aircraft")`, 60_000);
    let seen = await quiet(page);
    expect.soft(seen.draws === 0 && seen.frames > 0, `the Diorama leading and settled: the map under it draws nothing ${JSON.stringify(seen)}`).toBe(true);
    // It drew before that: it is at rest, not missing.
    expect.soft(await page.evaluate("window.__mapDraws"), "... having drawn to begin with").toBeGreaterThan(0);
    expect.soft(await opacity(page), "... its markers hidden").toBe(0);

    // A theme change reloads the style, whose markers are drawn at full strength until the unchanged reveal is put back.
    await pressInMenu(page, "Map style", "Dark");
    await page.locator("main[data-theme='dark']").waitFor();
    await waitForTruthy(page, `!!${GLOBE} && ${GLOBE}.map.getPaintProperty("airports", "circle-opacity") === 0`, 20_000).catch(() => {});
    seen = await quiet(page);
    expect.soft(seen.draws, "a theme change under the Diorama: the map comes back to rest").toBe(0);
    expect.soft(await faded(page), "... all it fades hidden again").toEqual(HIDDEN);

    // Lines learned meanwhile wait for the map to show.
    await page.evaluate(`${GLOBE}.addRoutes({ SMOKE1: [...${GLOBE}.routes.values()][0] })`);
    seen = await drawsOver(page, 2000);
    expect.soft(seen.draws === 0 && !!(await page.evaluate(`${GLOBE}.owed.arcs`)), `a route learned under the Diorama: the map draws nothing for it yet ${JSON.stringify(seen)}`).toBe(true);
    await page.evaluate(`${GLOBE}.setProcedure(null, { latitude: 33.64, longitude: -84.43 })`);
    seen = await drawsOver(page, 2000);
    expect.soft(seen.draws === 0 && !!(await page.evaluate(`${GLOBE}.owed.procedure`)), `a procedure learned under the Diorama: the map draws nothing for it yet ${JSON.stringify(seen)}`).toBe(true);

    // A style rebuilt from scratch, as after a lost WebGL context, has its markers at full strength too.
    await page.evaluate(`(() => { const m = ${GLOBE}.map; const s = m.getStyle(); for (const l of s.layers) if (l.id === "airports") l.paint["circle-opacity"] = 1; m.setStyle(s, { diff: false }); })()`);
    await waitForTruthy(page, `!!${GLOBE} && ${GLOBE}.map.getLayer("aircraft") && ${GLOBE}.map.getPaintProperty("airports", "circle-opacity") === 0`, 20_000).catch(() => {});
    expect.soft(await opacity(page), "a style rebuilt under the Diorama: the markers are hidden again").toBe(0);

    // A camera the Diorama moves is followed: turned a little, the map under it draws, and rests again.
    await quiet(page);
    const before = (await page.evaluate("window.__mapDraws")) as number;
    await page.locator("[role='application']").focus();
    await page.keyboard.press("q");
    await expect.soft.poll(() => page.evaluate("window.__mapDraws") as Promise<number>, { message: "the Diorama's camera turned: the map follows it", timeout: 15_000 }).toBeGreaterThan(before);
    seen = await quiet(page);
    expect.soft(seen.draws, "... and rests again").toBe(0);

    // A camera put somewhere else (an address edited by hand) is brought back under the Diorama's own.
    const at = (await page.evaluate(`${GLOBE}.map.getZoom()`)) as number;
    await page.evaluate("location.hash = '#map=5/40/-100'");
    await expect
      .soft.poll(async () => { const backTo = (await page.evaluate(`({ zoom: ${GLOBE}.map.getZoom(), hash: location.hash })`)) as { zoom: number; hash: string }; return Math.abs(backTo.zoom - at) < 0.01 && !backTo.hash.startsWith("#map=5/") ? true : JSON.stringify({ at, ...backTo }); }, { message: "a map camera moved from under the Diorama is brought back to it, the address too", timeout: 15_000 })
      .toBe(true);
    await page.evaluate("history.replaceState(history.state, '', location.pathname + location.search)");
    await expect.soft.poll(() => page.evaluate("location.hash") as Promise<string>, { message: "... and an address that loses the camera has it written back", timeout: 15_000 }).toMatch(/#map=/);

    // The Handover out, and back in.
    for (let i = 0; i < 40 && !((await page.locator("main[data-on-map]").count()) && (await opacity(page)) === 1); i++) {
      await openMenu(page);
      await press(page, "button:text-is('Zoom out')");
      await settled(page);
    }
    await closeMenu(page);
    const led = await drawsOver(page, 2000);
    expect.soft(led.draws > 0 && (await opacity(page)) === 1, `the Handover to the World map: it draws, its markers at full strength ${JSON.stringify(led)}`).toBe(true);
    expect.soft(await page.evaluate(`${GLOBE}.owed.arcs || ${GLOBE}.owed.procedure`), "... and the route and the procedure learned under the Diorama are drawn").toBeFalsy();
    await pressInMenu(page, "Map style", "Light");
    // `reveal` is -1 from the style's load until the reveal is set on it: full strength alone is also what a fresh style has.
    await expect.soft.poll(async () => [await opacity(page), await page.evaluate(`${GLOBE}.reveal`)], { message: "a theme change on the World map: its markers stay at full strength, the reveal set again", timeout: 15_000 }).toEqual([1, 0]);
    await pressInMenu(page, "View", "Reset view");
    await page.locator("main:not([data-on-map])").waitFor({ timeout: 60_000 });
    seen = await quiet(page);
    expect.soft((await opacity(page)) === 0 && seen.draws === 0, `the Handover back to the Diorama: the markers are hidden and the map rests ${JSON.stringify(seen)}`).toBe(true);
  });

  test("a Journey on the map: the followed flight is drawn, and moves", async ({ app, page }) => {
    await page.addInitScript(COUNT_DRAWS);
    await stubEnRouteFlight(page);
    await app.open("fixture=1", { hash: JOURNEY_AT, hold: false });
    await app.waitForMap();
    await startJourney(page);
    await waitForTruthy(page, `!!${GLOBE} && ${GLOBE}.map.getPaintProperty("journey-aircraft", "icon-opacity") === 1`, 60_000).catch(() => {});
    const centre = () => page.evaluate(`${GLOBE}.map.getCenter().lng`);
    const from = await centre();
    const flown = await drawsOver(page, 2000);
    expect.soft(await centre(), "a Journey on the map: the camera goes with its flight").not.toBe(from);
    expect.soft(flown.draws > 0 && (await opacity(page, "journey-aircraft", "icon-opacity")) === 1, `a Journey on the map: it draws, its flight at full strength ${JSON.stringify(flown)}`).toBe(true);
  });
});

/** How near a canvas's ratio must be to the one wanted, how long it has to get there, and how often it is read, ms. */
const RATIO_TOLERANCE = 0.02;
const RATIO_WAIT_MS = 15_000;
const RATIO_POLL_MS = 200;

test.describe("the map's canvas ratio", () => {
  test.use({ deviceScaleFactor: 3 });
  test("capped at 2x, as the Diorama's is, and following the screen's", async ({ app, page }) => {
    await app.open("fixture=1", { hold: false });
    await page.locator(ROWS).first().waitFor({ state: "attached", timeout: 60_000 });
    await waitForTruthy(page, `!!${GLOBE}`, 60_000);
    await settled(page, 30_000);
    const scale = (selector: string) =>
      page.evaluate((s) => {
        const canvas = document.querySelector<HTMLCanvasElement>(s)!;
        return Math.round((100 * canvas.width) / canvas.getBoundingClientRect().width) / 100;
      }, selector);
    const map = () => scale(".maplibregl-canvas");
    expect.soft([await map(), await scale("[role='application'] canvas")], "3x screen: the map's canvas is drawn at 2x, as the Diorama's is").toEqual([2, 2]);
    const cdp = await page.context().newCDPSession(page);
    for (const [dpr, want] of [[1, 1], [2.5, 2], [1.5, 1.5], [3, 2]]) {
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: HEIGHT, deviceScaleFactor: dpr, mobile: true });
      // Within the first frames after: few a second on software GL, so waited for rather than slept through.
      await expect
        .soft.poll(async () => { const seen = await map(); return Number.isFinite(seen) && Math.abs(seen - want) < RATIO_TOLERANCE ? true : seen; }, { message: `... and at ${want}x once the screen is ${dpr}x`, timeout: RATIO_WAIT_MS, intervals: [RATIO_POLL_MS] })
        .toBe(true);
    }
  });
});
