/**
 * What scripts/smoke.mjs still runs of the ported scripts/smoke-phone.mjs, kept here (not run on its own) until
 * smoke.mjs is ported too. Its checks are e2e/chrome's specs now.
 */

/**
 * Smoke checks for phones: every control inside the screen from 280 px up and with the root font size enlarged, the text
 * inputs at the 16 px an iPhone browser asks for before it stops zooming the page in on them, the World map at rest
 * while the Diorama covers it, and the map's canvas capped at 2x. scripts/smoke.mjs runs it with the rest.
 */

import { CALLSIGN, HEX } from "../en-route.mjs";
import { HEIGHT, setSize, SIZES, sweep, THEMES } from "../sizes.mjs";
import { GLOBE, selectOnMap, sleep, waitForTruthy } from "../page.mjs";
import { CARD, closeMenu, HANDLE, heightIs, openMenu, press, pressInMenu, ROWS, searchFor, sheetTo } from "../sheet.mjs";

const PHONE = { isMobile: true, hasTouch: true };

const AIRPORTS = "button[aria-label$='change airport']";
const SHARE = "button[aria-label='Share this view']";
const TABS = ["pulse", "board", "movements"].map((tab) => `#column-tab-${tab}`);

/** Everything off the screen at this size: at each height of the Sheet, with each of its tabs, the picker, share, the menu and search open, and (in the Diorama) with a flight's card. */
async function sweepOpen(page, surface) {
  const found = [];
  const look = async (what, closed = false) => found.push(...(await page.evaluate(sweep, closed)).map((f) => `${what}: ${f}`));
  // What folds inside it: the filters' whole lists, the movements' every row.
  const unfold = async (what) => {
    const folds = page.locator("button[aria-expanded='false'] >> visible=true").filter({ hasText: /^(Show|See) |more$/ });
    for (let i = await folds.count(); i > 0; i--) await folds.first().evaluate((el) => el.click());
    await sleep(50);
    await look(`${what}, unfolded`);
  };
  const heights = async (what) => {
    for (const height of ["tucked", "half", "full"]) {
      await sheetTo(page, height);
      await look(`${what} ${height}`, true);
    }
  };
  await heights(surface);
  if (surface === "diorama")
    for (const tab of TABS) {
      await press(page, tab);
      await sleep(80);
      if ((await page.locator(tab).getAttribute("aria-selected")) !== "true") found.push(`${tab}: did not open`);
      await look(tab);
      await unfold(tab);
    }
  for (const [what, selector] of [["share", SHARE], ["airports", AIRPORTS]]) {
    await press(page, selector);
    await sleep(80);
    if ((await page.locator(selector).first().getAttribute("aria-expanded")) !== "true") found.push(`${what}: did not open`);
    await look(what);
    await press(page, selector);
    await sleep(50);
  }
  await openMenu(page);
  await press(page, "button[aria-label^='Filters']");
  await sleep(80);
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

/** Where the World map opens to follow the flight the smokes know in the fixture's sky (lib/en-route.mjs). */
const JOURNEY_AT = "#map=7/33.6/-84.4";

/** Selects that flight on the map and waits for its card, its own reads answered here. */
async function selectFlight(page) {
  const t0 = Date.now() / 1000;
  await page.route(`**/api/hex/${HEX}`, (route) => {
    const now = Date.now() / 1000;
    // 0.0021 degrees of longitude a second at 33.7 degrees north: 420 kt.
    const aircraft = { id: HEX, callsign: CALLSIGN, typeCode: "A320", military: false, latitude: 33.7, longitude: -85.4 - (now - t0) * 0.0021, altitudeFt: 11000, onGround: false, groundSpeedKt: 420, trackDeg: 270, verticalRateFpm: 800 };
    return route.fulfill({ json: { hex: HEX, time: now, aircraft } });
  });
  await page.route(`**/api/flight/${CALLSIGN}`, (route) => route.fulfill({ json: { callsign: CALLSIGN, route: null } }));
  await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
  // The Diorama's own card is on the page as well, hidden while the map leads.
  const follow = page.locator(`${CARD} button[aria-label='Follow this flight'] >> visible=true`).first();
  await follow.waitFor({ timeout: 20_000 });
  return follow;
}

/** Selects the flight and follows it: the Journey's card, its cameras offered. */
async function startJourney(page) {
  const follow = await selectFlight(page);
  await follow.evaluate((el) => el.click());
  await page.getByRole("group", { name: "En-route camera" }).waitFor({ timeout: 30_000 });
}

const report = (found) => (found.length ? `${found.length}: ${found.slice(0, 6).join("; ")}` : "");

async function layoutChecks({ browser, base, check }) {
  for (const theme of THEMES) {
    const themed = theme === "light" ? "" : `&theme=${theme}`;
    const surfaces = [
      ["diorama", `?fixture=1${themed}`, HANDLE],
      ["map", `?fixture=1${themed}#map=8.5/33.6/-85.4`, "main[data-on-map]"],
      ["flight", `?fixture=1${themed}${JOURNEY_AT}`, "main[data-on-map]"],
      ["journey", `?fixture=1${themed}${JOURNEY_AT}`, "main[data-on-map]"],
    ];
    for (const [surface, path, ready] of surfaces) {
      const page = await browser.newPage({ viewport: { width: 390, height: HEIGHT }, ...PHONE });
      // The radar's frames come from a third party: with none, its note (the longest it has) is what is laid out.
      await page.route(/rainviewer\.com/, (route) => route.abort());
      await page.goto(`${base}/${path}`);
      await page.locator(ready).first().waitFor({ timeout: 90_000 });
      await sleep(1000);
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
        check(`${surface} ${theme} ${size.width} at ${size.percent}%: every control is on screen, at each height and with each part open, and 44 px`, found.length === 0, report(found));
      }
      await page.close();
    }
    // A late feed and one that is gone: the labels the time bar's LIVE button is widest with.
    for (const feed of ["stale", "offline"]) {
      const page = await browser.newPage({ viewport: { width: 390, height: HEIGHT }, ...PHONE });
      await page.goto(`${base}/?fixture=1&feed=${feed}${themed}`);
      await page.locator(`[data-live='${feed}']`).first().waitFor({ state: "attached", timeout: 60_000 });
      await sheetTo(page, "full");
      const found = [];
      for (const size of SIZES) {
        await setSize(page, size);
        found.push(...(await page.evaluate(sweep, true)).map((f) => `${size.width} at ${size.percent}%: ${f}`));
      }
      check(`diorama ${theme}, feed ${feed}: every control is on screen at every size`, found.length === 0, report(found));
      await page.close();
    }
  }
}

async function inputChecks({ browser, base, check }) {
  /** The text inputs and selects on show and their computed size, with search, the airport list and then the share panel open. */
  const sizes = async (page) => {
    const read = () => page.evaluate(() => [...document.querySelectorAll("main input:not([type='range']), main select")].filter((el) => el.checkVisibility()).map((el) => [el.placeholder || el.id, parseFloat(getComputedStyle(el).fontSize)]));
    const all = [];
    const add = async () => all.push(...(await read()).filter(([name]) => !all.some(([n]) => n === name)));
    await press(page, "[data-open-search]");
    await add();
    await press(page, "section[aria-label='Search'] button[aria-label='Close']");
    await sheetTo(page, "half");
    for (const opener of [AIRPORTS, SHARE]) {
      await press(page, opener);
      await sleep(150);
      await add();
      await press(page, opener);
    }
    return all;
  };
  const cases = [
    ["390x844", { width: 390, height: 844 }, 3],
    ["820x1180", { width: 820, height: 1180 }, 3],
    ["1279x800", { width: 1279, height: 800 }, 3], // the last width below xl
    ["844x390", { width: 844, height: 390 }, 3],
  ];
  for (const [name, viewport, count] of cases) {
    const page = await browser.newPage({ viewport, ...PHONE });
    await page.goto(`${base}/?fixture=1`);
    await page.locator(HANDLE).waitFor({ state: "attached", timeout: 60_000 });
    const all = await sizes(page);
    check(`${name}: every text input and select is 16 px or more, so an iPhone does not zoom in on it`, all.length === count && all.every(([, px]) => px >= 16), JSON.stringify(all));
    await page.close();
  }
  const map = await browser.newPage({ viewport: { width: 390, height: 844 }, ...PHONE });
  await map.goto(`${base}/?fixture=1#map=8.5/33.6/-85.4`);
  await map.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
  const onMap = await sizes(map);
  check("the World map at 390x844: every text input and select is 16 px or more", onMap.length >= 3 && onMap.every(([, px]) => px >= 16), JSON.stringify(onMap));
  await map.close();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${base}/?fixture=1`);
  await page.locator(ROWS).first().waitFor({ timeout: 60_000 });
  const all = await sizes(page);
  check("1440x900: the search, the airport list's box and the share link are 16 px as on a phone", JSON.stringify(all.map(([, px]) => px)) === "[16,16,16]", JSON.stringify(all));
  await page.close();
}

/** An init script that counts the draw calls on the World map's canvas, whichever call makes them. */
const COUNT_DRAWS = () => {
  window.__mapDraws = 0;
  for (const call of ["drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced", "drawRangeElements"]) {
    const own = WebGL2RenderingContext.prototype[call];
    WebGL2RenderingContext.prototype[call] = function (...args) {
      if (this.canvas.classList?.contains("maplibregl-canvas")) window.__mapDraws++;
      return own.apply(this, args);
    };
  }
};

/** Draws on the map's canvas, and the page's frames, over `ms`. */
const drawsOver = (page, ms) =>
  page.evaluate(
    (time) =>
      new Promise((done) => {
        const from = window.__mapDraws;
        const start = performance.now();
        let frames = 0;
        const step = (now) => (now - start > time ? done({ draws: window.__mapDraws - from, frames }) : (frames++, requestAnimationFrame(step)));
        requestAnimationFrame(step);
      }),
    ms,
  );

/** The first 2 s with no draw in them, or the last 2 s looked at: the map's tiles load, and fade in, first. */
async function quiet(page, ms = 60_000) {
  const end = Date.now() + ms;
  for (;;) {
    const seen = await drawsOver(page, 2000);
    if (seen.draws === 0 || Date.now() > end) return seen;
  }
}

const opacity = (page, layer = "airports", property = "circle-opacity") => page.evaluate(`${GLOBE}.map.getPaintProperty(${JSON.stringify(layer)}, ${JSON.stringify(property)})`);

/** What the Handover fades, as the map's style has it: the traffic, the airports, their labels, the trails and the risen buildings. */
const faded = (page) =>
  page.evaluate(`(() => { const m = ${GLOBE}.map; const at = (l, p) => { const v = m.getPaintProperty(l, p); return Array.isArray(v) ? v[1] : v; }; return [at("aircraft", "icon-opacity"), at("airports", "circle-opacity"), at("airport-labels", "text-opacity"), at("trails-cruise", "line-opacity"), m.getPaintProperty("buildings-3d", "fill-extrusion-opacity")]; })()`);
const HIDDEN = "[0,0,0,0,0.92]";

async function drawChecks({ browser, base, check }) {
  const page = await browser.newPage({ viewport: { width: 390, height: HEIGHT }, ...PHONE });
  await page.addInitScript(COUNT_DRAWS);
  await page.goto(`${base}/?fixture=1`);
  await page.locator(ROWS).first().waitFor({ state: "attached", timeout: 60_000 });
  await waitForTruthy(page, `!!${GLOBE} && !!${GLOBE}.map.getLayer("aircraft")`, 60_000);
  let seen = await quiet(page);
  check("the Diorama leading and settled: the map under it draws nothing", seen.draws === 0 && seen.frames > 0, JSON.stringify(seen));
  // It drew before that: it is at rest, not missing.
  check("... having drawn to begin with, its markers hidden", (await page.evaluate("window.__mapDraws")) > 0 && (await opacity(page)) === 0, `opacity ${await opacity(page)}`);

  // A theme change reloads the style, whose markers are drawn at full strength until the unchanged reveal is put back.
  await pressInMenu(page, "Map style", "Dark");
  await page.locator("main[data-theme='dark']").waitFor();
  await waitForTruthy(page, `!!${GLOBE} && ${GLOBE}.map.getPaintProperty("airports", "circle-opacity") === 0`, 20_000).catch(() => {});
  seen = await quiet(page);
  check("a theme change under the Diorama: the map comes back to rest", seen.draws === 0, JSON.stringify(seen));
  check("... all it fades hidden again", JSON.stringify(await faded(page)) === HIDDEN, JSON.stringify(await faded(page)));

  // Lines learned meanwhile wait for the map to show.
  await page.evaluate(`${GLOBE}.addRoutes({ SMOKE1: [...${GLOBE}.routes.values()][0] })`);
  seen = await drawsOver(page, 2000);
  check("a route learned under the Diorama: the map draws nothing for it yet", seen.draws === 0 && (await page.evaluate(`${GLOBE}.owed.arcs`)), JSON.stringify(seen));

  await page.evaluate(`${GLOBE}.setProcedure(null, { latitude: 33.64, longitude: -84.43 })`);
  seen = await drawsOver(page, 2000);
  check("a procedure learned under the Diorama: the map draws nothing for it yet", seen.draws === 0 && (await page.evaluate(`${GLOBE}.owed.procedure`)), JSON.stringify(seen));

  // A style rebuilt from scratch, as after a lost WebGL context, has its markers at full strength too.
  await page.evaluate(`(() => { const m = ${GLOBE}.map; const s = m.getStyle(); for (const l of s.layers) if (l.id === "airports") l.paint["circle-opacity"] = 1; m.setStyle(s, { diff: false }); })()`);
  await waitForTruthy(page, `!!${GLOBE} && ${GLOBE}.map.getLayer("aircraft") && ${GLOBE}.map.getPaintProperty("airports", "circle-opacity") === 0`, 20_000).catch(() => {});
  check("a style rebuilt under the Diorama: the markers are hidden again", (await opacity(page)) === 0, `opacity ${await opacity(page)}`);

  // A camera the Diorama moves is followed: turned a little, the map under it draws, and rests again.
  await quiet(page);
  const before = await page.evaluate("window.__mapDraws");
  await page.locator("[role='application']").focus();
  await page.keyboard.press("q");
  await sleep(1500);
  check("the Diorama's camera turned: the map follows it", (await page.evaluate("window.__mapDraws")) > before);
  seen = await quiet(page);
  check("... and rests again", seen.draws === 0, JSON.stringify(seen));

  // A camera put somewhere else (an address edited by hand) is brought back under the Diorama's own.
  const at = await page.evaluate(`${GLOBE}.map.getZoom()`);
  await page.evaluate("location.hash = '#map=5/40/-100'");
  await sleep(2000);
  const back = await page.evaluate(`({ zoom: ${GLOBE}.map.getZoom(), hash: location.hash })`);
  check("a map camera moved from under the Diorama is brought back to it, the address too", Math.abs(back.zoom - at) < 0.01 && !back.hash.startsWith("#map=5/"), JSON.stringify({ at, ...back }));
  await page.evaluate("history.replaceState(history.state, '', location.pathname + location.search)");
  await sleep(2000);
  check("... and an address that loses the camera has it written back", /#map=/.test(await page.evaluate("location.hash")), await page.evaluate("location.hash"));

  // The Handover out, and back in.
  for (let i = 0; i < 40 && !((await page.locator("main[data-on-map]").count()) && (await opacity(page)) === 1); i++) {
    await openMenu(page);
    await press(page, "button:text-is('Zoom out')");
    await sleep(600);
  }
  await closeMenu(page);
  const led = await drawsOver(page, 2000);
  check("the Handover to the World map: it draws, its markers at full strength", led.draws > 0 && (await opacity(page)) === 1, `opacity ${await opacity(page)}, ${JSON.stringify(led)}`);
  check("... and the route and the procedure learned under the Diorama are drawn", !(await page.evaluate(`${GLOBE}.owed.arcs || ${GLOBE}.owed.procedure`)));
  await pressInMenu(page, "Map style", "Light");
  await sleep(2000);
  // `reveal` is -1 from the style's load until the reveal is set on it: full strength alone is also what a fresh style has.
  check("a theme change on the World map: its markers stay at full strength, the reveal set again", (await opacity(page)) === 1 && (await page.evaluate(`${GLOBE}.reveal`)) === 0, `opacity ${await opacity(page)}`);
  await pressInMenu(page, "View", "Reset view");
  await page.locator("main:not([data-on-map])").waitFor({ timeout: 60_000 });
  seen = await quiet(page);
  check("the Handover back to the Diorama: the markers are hidden and the map rests", (await opacity(page)) === 0 && seen.draws === 0, `opacity ${await opacity(page)}, ${JSON.stringify(seen)}`);
  await page.close();

  // A Journey on the map: the followed flight is drawn, and moves.
  const journey = await browser.newPage({ viewport: { width: 390, height: HEIGHT }, ...PHONE });
  await journey.addInitScript(COUNT_DRAWS);
  await journey.goto(`${base}/?fixture=1${JOURNEY_AT}`);
  await journey.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
  await startJourney(journey);
  await waitForTruthy(journey, `!!${GLOBE} && ${GLOBE}.map.getPaintProperty("journey-aircraft", "icon-opacity") === 1`, 60_000).catch(() => {});
  const centre = () => journey.evaluate(`${GLOBE}.map.getCenter().lng`);
  const from = await centre();
  const flown = await drawsOver(journey, 2000);
  check("a Journey on the map: the camera goes with its flight", (await centre()) !== from, `${from}`);
  check("a Journey on the map: it draws, its flight at full strength", flown.draws > 0 && (await opacity(journey, "journey-aircraft", "icon-opacity")) === 1, `${await opacity(journey, "journey-aircraft", "icon-opacity")}, ${JSON.stringify(flown)}`);
  await journey.close();
}

/** How near a canvas's ratio must be to the one wanted, how long it has to get there, and how often it is read, ms. */
const RATIO_TOLERANCE = 0.02;
const RATIO_WAIT_MS = 15_000;
const RATIO_POLL_MS = 200;

async function ratioChecks({ browser, base, check }) {
  const context = await browser.newContext({ viewport: { width: 390, height: HEIGHT }, deviceScaleFactor: 3, ...PHONE });
  const page = await context.newPage();
  await page.goto(`${base}/?fixture=1`);
  await page.locator(ROWS).first().waitFor({ state: "attached", timeout: 60_000 });
  await waitForTruthy(page, `!!${GLOBE}`, 60_000);
  await sleep(1000);
  const scale = (selector) =>
    page.evaluate((s) => {
      const canvas = document.querySelector(s);
      return Math.round((100 * canvas.width) / canvas.getBoundingClientRect().width) / 100;
    }, selector);
  const map = () => scale(".maplibregl-canvas");
  check("3x screen: the map's canvas is drawn at 2x, as the Diorama's is", (await map()) === 2 && (await scale("[role='application'] canvas")) === 2, `map ${await map()}`);
  const cdp = await context.newCDPSession(page);
  for (const [dpr, want] of [[1, 1], [2.5, 2], [1.5, 1.5], [3, 2]]) {
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: HEIGHT, deviceScaleFactor: dpr, mobile: true });
    // Within the first frames after: few a second on software GL, so waited for rather than slept through.
    const end = Date.now() + RATIO_WAIT_MS;
    // What is not a number is never there: a ratio that cannot be read is read again.
    const there = (ratio) => Number.isFinite(ratio) && Math.abs(ratio - want) < RATIO_TOLERANCE;
    let seen = await map();
    while (!there(seen) && Date.now() < end) {
      await sleep(RATIO_POLL_MS);
      seen = await map();
    }
    check(`... and at ${want}x once the screen is ${dpr}x`, there(seen), `${seen}`);
  }
  await context.close();
}

const PARTS = { layout: layoutChecks, inputs: inputChecks, draws: drawChecks, ratio: ratioChecks };

export async function phoneChecks(args, parts = Object.keys(PARTS)) {
  for (const part of parts) await PARTS[part](args);
}

