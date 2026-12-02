/**
 * Smoke checks for the Sheet (CONTEXT.md), on the frozen fixture: its three heights on a phone, by its handle, the
 * keyboard, a drag and a flick; that a drag is its transform alone; what a tap on the map, a pick and a 3D camera do
 * to it; the home of every control; and the panel it is docked as everywhere else. scripts/smoke.mjs runs them with
 * the rest; on their own, against a server already running, all of them or one part (a name in PARTS):
 *
 *   SMOKE_URL=http://localhost:3133 node scripts/smoke-sheet.mjs [part]
 */

import { launchChrome } from "./lib/chrome.mjs";
import { CALLSIGN, HEX } from "./lib/en-route.mjs";
import { fiber, GLOBE, selectOnMap, sleep, waitForTruthy } from "./lib/page.mjs";
import { CAMERAS, CARD, closeMenu, FOLLOW, HANDLE, heightIs, heightOf, layersAre, MENU, openMenu, press, ROWS, SEARCH, searchFor, sheetTo } from "./lib/sheet.mjs";

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const SCENE = fiber("c.composer && c.renderer", { from: "[role='application']" });
const SHEET = "[data-sheet]";
/** Empty map on the phone, under the top bar and clear of the airfield. */
const EMPTY = { x: 60, y: 150 };

export async function sheetChecks({ browser, base, check, only }) {
  const open = async (path = "/?fixture=1", options = PHONE) => {
    const context = await browser.newContext({ reducedMotion: "reduce", ...options });
    const page = await context.newPage();
    const problems = [];
    page.on("pageerror", (e) => problems.push(String(e)));
    page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && problems.push(m.text()));
    await page.goto(`${base}${path}`);
    if (path.includes("#map=")) {
      await page.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
      await waitForTruthy(page, `!!${GLOBE} && ${GLOBE}.drawn.length > 0`, 60_000);
    } else {
      await waitForTruthy(page, `!!${SCENE} && !!document.querySelector("#movements-rows li")`, 60_000);
      await waitForTruthy(page, `!!document.querySelector("[data-sheet]").style.height || document.querySelector("[data-sheet]").dataset.sheet === "docked"`, 20_000);
    }
    await sleep(1000);
    return { page, problems, context, close: () => context.close() };
  };
  const tallOf = (page) => page.locator(SHEET).evaluate((el) => Math.round(el.getBoundingClientRect().height));
  const bottomOf = (page, selector) => page.locator(selector).first().evaluate((el) => el.getBoundingClientRect().bottom);
  const handleName = (page) => page.locator(HANDLE).getAttribute("aria-label");
  const cardShows = (page) => page.locator(CARD).count().then((n) => n > 0);
  const cardGoes = (page) => page.locator(CARD).waitFor({ state: "detached", timeout: 30_000 }).then(() => true, () => false);
  const cardComes = (page) => page.locator(CARD).waitFor({ timeout: 30_000 }).then(() => true, () => false);
  const pickRow = async (page, n = 0) => {
    await page.locator(ROWS).nth(n).evaluate((el) => el.click());
    return cardComes(page);
  };
  /** A finger drawn from one point to another over `ms`, in steps, then lifted (or left down, with `hold`). */
  const drag = async (page, from, to, ms, { steps = 12, hold = false, during = async () => {} } = {}) => {
    const cdp = await page.context().newCDPSession(page);
    const point = (x, y) => [{ x, y, id: 1 }];
    // A flick's events carry its own times: a page drawn by software GL can be slow to take them. A list scrolls by the page's.
    const began = Date.now() / 1000;
    const flick = ms < 250;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(from.x, from.y), ...(flick && { timestamp: began }) });
    for (let i = 1; i <= steps; i++) {
      await sleep(ms / steps);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps), ...(flick && { timestamp: began + (ms * i) / steps / 1000 }) });
    }
    await during();
    if (!hold) await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], ...(flick && { timestamp: began + ms / 1000 }) });
    await cdp.detach().catch(() => {});
  };
  const top = (page) => page.locator(SHEET).evaluate((el) => el.getBoundingClientRect().top);
  /** The flight the smokes know, its own reads answered here. */
  const stubFlight = async (context) => {
    const t0 = Date.now() / 1000;
    await context.route(`**/api/hex/${HEX}`, (r) => {
      const time = Date.now() / 1000;
      return r.fulfill({ json: { hex: HEX, time, aircraft: { id: HEX, callsign: CALLSIGN, typeCode: "A320", military: false, latitude: 33.7, longitude: -85.4 - (time - t0) * 0.0021, altitudeFt: 11000, onGround: false, groundSpeedKt: 420, trackDeg: 270, verticalRateFpm: 800 } } });
    });
    await context.route(`**/api/flight/${CALLSIGN}`, (r) => r.fulfill({ json: { callsign: CALLSIGN, route: null } }));
  };
  const PARTS = {
    async heights() {
      const { page, problems, close } = await open();
      check("sheet: the page opens Tucked, 100 px", (await heightOf(page)) === "tucked" && (await tallOf(page)) === 100, `${await heightOf(page)} ${await tallOf(page)}`);
      const row = await page.locator("section[aria-label='Airport'] h2").innerText();
      check("sheet: Tucked shows the airport, its counts and wind, and the way to its movements", row === "ATL Live" && /^\d+ tracked, wind /.test(await page.locator("section[aria-label='Airport'] h2 + p").innerText()) && (await page.getByRole("button", { name: "Movements", exact: true }).isVisible()));
      check("sheet: ... and hides the rest of it, from the keyboard as well", (await page.locator(".sheet-rest").first().evaluate((el) => getComputedStyle(el).visibility)) === "hidden");
      const said = [];
      for (const height of ["half", "full", "tucked"]) {
        await page.locator(HANDLE).click();
        said.push([(await heightIs(page, height)) && (await heightOf(page)), await handleName(page), await tallOf(page)]);
      }
      check("sheet: the handle goes up a step, and from Full to Tucked, and says which it is at", JSON.stringify(said.map(([h, name]) => [h, name])) === JSON.stringify([["half", "Sheet height: Half"], ["full", "Sheet height: Full"], ["tucked", "Sheet height: Tucked"]]), JSON.stringify(said));
      const bar = await bottomOf(page, "[data-top-chrome]");
      check("sheet: Half is 56% of the screen at the most, Full leaves a strip of map under the top bar", said[0][2] <= 473 && said[0][2] > 200 && 844 - said[1][2] === Math.max(100, Math.round(bar + 16)), `${said[0][2]}, ${said[1][2]}, bar ${bar}`);
      await page.locator(HANDLE).focus();
      const keys = [];
      for (const key of ["ArrowUp", "ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "Enter"]) {
        await page.keyboard.press(key);
        await sleep(150);
        keys.push(await heightOf(page));
      }
      check("sheet: the keyboard reaches every height", JSON.stringify(keys) === JSON.stringify(["half", "full", "full", "half", "tucked", "half"]), keys.join(" "));
      check("sheet: no page or console error", problems.length === 0, problems.slice(0, 2).join(" | "));
      await close();
    },

    async drags() {
      const { page, close } = await open();
      const grab = async () => ({ x: 120, y: Math.round(await top(page)) + 60 });
      let from = await grab();
      await drag(page, from, { x: 120, y: from.y - 290 }, 500);
      check("sheet: a drag up of the title row rests at the nearest height", await heightIs(page, "half"), await heightOf(page));
      from = await grab();
      await drag(page, from, { x: 120, y: from.y - 60 }, 500);
      check("sheet: ... and goes back where it was when that is nearest", await heightIs(page, "half"), await heightOf(page));
      from = await grab();
      await drag(page, from, { x: 120, y: from.y - 60 }, 80, { steps: 4 });
      check("sheet: a flick goes one step up", await heightIs(page, "full"), await heightOf(page));
      check("sheet: ... and Back knows of it: one entry for the height", await layersAre(page, 1));
      // At Full the list scrolls first.
      await page.locator("#movements-rows ~ * button, button:has-text('more moving')").first().evaluate((el) => el.click());
      await sleep(200);
      const scrolled = () => page.locator("[data-sheet-body]").evaluate((el) => el.scrollTop);
      await drag(page, { x: 120, y: 650 }, { x: 120, y: 350 }, 400);
      await sleep(600);
      const down = await scrolled();
      check("sheet: at Full a drag up of the list scrolls it", down > 100 && (await heightOf(page)) === "full", `${down}`);
      await drag(page, { x: 120, y: 400 }, { x: 120, y: 440 }, 300);
      await sleep(400);
      check("sheet: ... a drag down scrolls it back first", (await scrolled()) < down && (await heightOf(page)) === "full", `${await scrolled()}`);
      await page.locator("[data-sheet-body]").evaluate((el) => el.scrollTo(0, 0));
      await drag(page, { x: 120, y: 300 }, { x: 120, y: 360 }, 80, { steps: 4 });
      check("sheet: ... and a pull down from its top lowers the Sheet", await heightIs(page, "half"), await heightOf(page));
      // A press on a control that becomes a drag is no press of it.
      const button = await page.locator("#column-tab-board").boundingBox();
      await drag(page, { x: button.x + 20, y: button.y + 20 }, { x: button.x + 20, y: button.y + 90 }, 80, { steps: 4 });
      await heightIs(page, "tucked");
      check("sheet: a drag that begins on a control moves the Sheet and does not press it", (await heightOf(page)) === "tucked" && (await page.locator("#column-tab-board").getAttribute("aria-selected")) === "false");
      // Mid-drag: the transform alone, nothing laid out or framed again.
      await page.evaluate(`(() => {
        const scene = ${SCENE};
        window.__framed = 0;
        for (const name of ["resize", "setFreeArea"]) { const own = scene[name].bind(scene); scene[name] = (...a) => { window.__framed++; return own(...a); }; }
        window.__sized = 0;
        new ResizeObserver(() => window.__sized++).observe(document.querySelector("[data-sheet]"));
      })()`);
      await sleep(2000);
      await page.evaluate("(window.__framed = window.__sized = 0)");
      from = await grab();
      let mid = null;
      await drag(page, from, { x: 120, y: from.y - 250 }, 600, {
        during: async () => {
          mid = await page.evaluate(`({ transform: document.querySelector("[data-sheet]").style.transform, framed: window.__framed, sized: window.__sized, visible: getComputedStyle(document.querySelector("[data-sheet-body]")).visibility })`);
        },
      });
      check("sheet: a drag moves it by its transform, what is in it showing, its box laid out once and the model framed not at all", /translateY\(/.test(mid.transform) && mid.framed === 0 && mid.sized <= 2 && mid.visible === "visible", JSON.stringify(mid));
      await heightIs(page, "half");
      await sleep(800);
      check("sheet: ... and the model is framed again once it has settled", (await page.evaluate("window.__framed")) > 0);
      await close();
      // Motion, where the reader has not asked for less.
      const moving = await open("/?fixture=1", { ...PHONE, reducedMotion: "no-preference" });
      await moving.page.evaluate(`(() => { window.__eased = 0; const own = Element.prototype.animate; Element.prototype.animate = function (...a) { if (this.matches("[data-sheet]")) window.__eased++; return own.apply(this, a); }; })()`);
      await moving.page.locator(HANDLE).click();
      check("sheet: it eases to its height, and snaps under reduced motion", (await heightIs(moving.page, "half")) && (await moving.page.evaluate("window.__eased")) === 1);
      await moving.close();
    },

    async taps() {
      const { page, problems, close } = await open();
      const tap = () => page.touchscreen.tap(EMPTY.x, EMPTY.y);
      await sheetTo(page, "full");
      check("sheet: a pick from Full lowers it to Half, with the card", (await pickRow(page, 1)) && (await heightIs(page, "half")));
      await tap();
      check("sheet: a tap on empty map tucks a raised Sheet and keeps the pick", (await heightIs(page, "tucked")) && (await cardShows(page)));
      await page.touchscreen.tap(EMPTY.x, EMPTY.y);
      check("sheet: ... and on a Tucked one lets the pick go", (await cardGoes(page)) && (await layersAre(page, 0)));
      check("sheet: a pick raises it from Tucked to Half", (await pickRow(page, 1)) && (await heightIs(page, "half")) && (await layersAre(page, 2)));
      await page.locator(FOLLOW).click();
      await waitForTruthy(page, `document.querySelector(${JSON.stringify(FOLLOW)}).dataset.follow === "on"`, 5_000);
      for (let i = 0; i < 3; i++) {
        await tap();
        await sleep(400);
      }
      check("sheet: taps on empty map never drop a followed flight", (await heightOf(page)) === "tucked" && (await page.locator(FOLLOW).getAttribute("data-follow")) === "on");
      check("sheet: following at Tucked, its row has Stop and the way to the cameras", (await page.locator(FOLLOW).innerText()) === "Stop" && (await page.locator("button[aria-label='Cameras']").isVisible()));
      check("sheet: no page or console error", problems.length === 0, problems.slice(0, 2).join(" | "));
      await close();
      // A link's flight leaves it Tucked.
      const link = await open(`/?fixture=1&flight=${await firstFlight()}`);
      check("sheet: a link's flight has its card, and leaves the Sheet Tucked", (await cardComes(link.page)) && (await heightOf(link.page)) === "tucked" && (await layersAre(link.page, 0)));
      await link.close();
    },

    /** The map: a pick, a tap, a Journey's 3D camera and another airport. */
    async map() {
      const { page, problems, context, close } = await open("/?fixture=1#map=7/33.6/-84.4");
      await stubFlight(context);
      await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
      check("sheet: a flight picked on the map raises it to Half", (await cardComes(page)) && (await heightIs(page, "half")));
      await page.touchscreen.tap(60, 160);
      check("sheet: a tap on empty map tucks it and keeps the pick", (await heightIs(page, "tucked")) && (await cardShows(page)));
      await page.locator(FOLLOW).click();
      await page.locator("section[aria-label^='Followed flight']").waitFor({ timeout: 30_000 });
      await page.locator("button[aria-label='Cameras']").click();
      check("sheet: a Journey's cameras are one press from Tucked", (await heightIs(page, "half")) && (await page.getByRole("group", { name: "En-route camera" }).isVisible()));
      await page.keyboard.press("2");
      check("sheet: a 3D camera tucks it", await heightIs(page, "tucked"));
      await page.touchscreen.tap(60, 200);
      await sleep(400);
      check("sheet: a tap on the map keeps the Journey", (await page.locator("section[aria-label^='Followed flight']").count()) === 1);
      await page.locator("section[aria-label^='Followed flight'] [data-follow]").click();
      check("sheet: Stop ends it, from Tucked", await page.locator("section[aria-label^='Followed flight']").waitFor({ state: "detached", timeout: 10_000 }).then(() => true, () => false));
      await sheetTo(page, "half");
      await press(page, "button[aria-label$='change airport']");
      await page.getByRole("combobox", { name: /Search airports/ }).fill("dfw");
      await page.keyboard.press("Enter");
      check("sheet: a picked airport tucks it", await heightIs(page, "tucked"));
      check("sheet: no page or console error on the map", problems.length === 0, problems.slice(0, 2).join(" | "));
      await close();
    },

    /** Every control of the app, where it lives now, on each kind of screen. */
    async homes() {
      for (const [name, options] of [["390x844", PHONE], ["667x375", { viewport: { width: 667, height: 375 }, isMobile: true, hasTouch: true }], ["1280x800", { viewport: { width: 1280, height: 800 } }]]) {
        const { page, problems, close } = await open("/?fixture=1", options);
        const docked = (await heightOf(page)) === null;
        const missing = [];
        const has = async (what, locator) => {
          const at = locator.first();
          if (!(await at.waitFor({ timeout: 5_000 }).then(() => true, () => false))) return missing.push(what);
          await at.scrollIntoViewIfNeeded();
          const hit = await at.evaluate((el) => {
            const r = el.getBoundingClientRect();
            const on = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
            return !!on && (el.contains(on) || on.contains(el));
          });
          if (!hit) missing.push(`${what} is covered`);
        };
        const button = (what, where = page) => has(what, where.getByRole("button", { name: what, exact: true }));
        const bar = page.locator("[data-top-bar]");
        await has("airport", bar.getByRole("button", { name: /change airport/ }));
        await has("search", bar.locator(SEARCH));
        await has("menu", bar.locator(MENU));
        check(`sheet ${name}: the top bar has the airport, search and one menu button, and nothing else`, missing.length === 0 && (await bar.getByRole("button").count()) === 3, missing.join(", "));
        missing.length = 0;
        await sheetTo(page, "full");
        for (const tab of ["movements", "pulse", "board"]) await has(tab, page.locator(`#column-tab-${tab}`));
        for (const camera of ["Orbit", "Tower", "Drone", "Approach"]) await button(camera, page.locator(CAMERAS));
        for (const what of ["counts", "wind"]) await has(what, page.locator(what === "counts" ? ".counts" : "[data-weather]"));
        const foot = page.locator("[data-time-bar]");
        for (const [what, at] of [["LIVE", foot.locator("[data-live]")], ["10x", foot.getByRole("button", { name: /10/ })], ["30x", foot.getByRole("button", { name: /30/ })], ["the moment", foot.locator("input[type='range']")], ["the clock", foot.locator("time")], ["share", foot.getByRole("button", { name: "Share this view" })]]) await has(what, at);
        check(`sheet ${name}: movements, Pulse, Board, the cameras, the counts and wind, the replay and share are in the Sheet`, missing.length === 0, missing.join(", "));
        missing.length = 0;
        await openMenu(page);
        await sheetTo(page, "full");
        const menu = page.locator("section[aria-label='Menu']");
        await has("filters", menu.locator("button[aria-label^='Filters']"));
        await has("alerts", menu.locator("[data-alerts]"));
        for (const style of ["Light", "Dark", "Satellite"]) await button(style, menu.getByRole("group", { name: "Map style" }));
        for (const choice of ["Low", "Medium", "High"]) await button(choice, menu.getByRole("group", { name: "Graphics" }));
        for (const turn of ["Turn left", "Turn right"]) await button(turn, menu);
        await has("the color key", menu.locator("[data-legend]"));
        for (const zoom of ["Zoom in", "Zoom out"]) await button(zoom, docked ? page.locator(".map-buttons") : menu);
        check(`sheet ${name}: filters, alerts, map style, graphics, turns and the color key are in the menu, zoom ${docked ? "on the map" : "in the menu"}`, missing.length === 0, missing.join(", "));
        // The dot, while filters or alerts are on.
        const dot = () => page.locator("[data-menu-dot]").count();
        const before = await dot();
        await press(page, "section[aria-label='Menu'] button[aria-label^='Filters']");
        await press(page, "[aria-label='Filters']:not(button) button[aria-pressed='false']");
        await page.locator("[data-menu-dot]").waitFor({ timeout: 5_000 }).catch(() => {});
        check(`sheet ${name}: a dot on the menu says a filter is on, in its name as well`, before === 0 && (await dot()) === 1 && (await page.locator(MENU).getAttribute("aria-label")) === "Menu, filters on");
        await closeMenu(page);
        check(`sheet ${name}: ... with the menu closed too, and closing it gives the Sheet back its height`, (await dot()) === 1 && (docked || (await heightOf(page)) === "full"));
        await close();
        // On the World map.
        const map = await open("/?fixture=1#map=7/32.3/-97.1", options);
        missing.length = 0;
        await openMenu(map.page);
        await has("radar", map.page.locator("[data-radar] button"));
        await has("reset", map.page.getByRole("button", { name: "Reset view" }));
        check(`sheet ${name}: on the World map the menu has the radar and the way back to the airport, and no color key or Diorama cameras`, missing.length === 0 && (await map.page.locator("[data-legend]").count()) === 0 && (await map.page.locator(CAMERAS).count()) === 0, missing.join(", "));
        check(`sheet ${name}: no page or console error`, problems.length + map.problems.length === 0, [...problems, ...map.problems].slice(0, 2).join(" | "));
        await map.close();
      }
    },

    async search() {
      const { page, close } = await open();
      await sheetTo(page, "half");
      await page.locator(SEARCH).click();
      check("sheet: search takes a phone's Sheet to Full, its field on top and focused", (await heightIs(page, "full")) && (await page.locator("#atc-search").evaluate((el) => el === document.activeElement && parseFloat(getComputedStyle(el).fontSize) >= 16 && el.getBoundingClientRect().top < 260)));
      await page.keyboard.press("Escape");
      check("sheet: closing it gives back the height it had", (await heightIs(page, "half")) && (await page.locator("#atc-search").count()) === 0);
      await page.keyboard.press("/");
      check("sheet: / opens it", (await page.locator("#atc-search").waitFor({ timeout: 5_000 }).then(() => true, () => false)) && (await page.locator("#atc-search").evaluate((el) => el === document.activeElement && el.value === "")));
      await searchFor(page, "DAL524");
      await page.locator("#atc-search-list [role='option']").first().waitFor({ timeout: 5_000 });
      await page.keyboard.press("Enter");
      check("sheet: a flight found shows its card at Half", (await cardComes(page)) && (await heightIs(page, "half")) && (await layersAre(page, 2)));
      await close();
      const wide = await open("/?fixture=1", { viewport: { width: 1280, height: 800 } });
      await wide.page.locator("[data-sheet-hide]").click();
      await wide.page.locator(SEARCH).click();
      check("sheet: search opens a hidden panel and fills it", (await wide.page.locator("#atc-search").isVisible()) && (await wide.page.locator(SHEET).isVisible()));
      await wide.close();
    },

    async docked() {
      for (const [width, height] of [[640, 900], [667, 375], [820, 1180], [956, 440], [1280, 800], [1920, 1080]]) {
        const { page, problems, close } = await open("/?fixture=1", { viewport: { width, height } });
        const box = await page.locator(SHEET).boundingBox();
        check(`sheet ${width}x${height}: docked at the right, 400 px wide, 16 px from the edges, no taller than the screen`, (await heightOf(page)) === null && Math.round(box.width) === 400 && Math.round(width - box.x - box.width) === 16 && Math.round(box.y) === 16 && box.y + box.height <= height - 15, JSON.stringify(box));
        check(`sheet ${width}x${height}: the top bar stands beside it`, await page.locator("[data-top-bar]").evaluate((el, left) => el.getBoundingClientRect().right <= left && el.getBoundingClientRect().width >= 190, box.x));
        check(`sheet ${width}x${height}: a pick is one entry, its card's`, (await pickRow(page)) && (await layersAre(page, 1)));
        await page.locator("[data-sheet-hide]").click();
        check(`sheet ${width}x${height}: Hide leaves the Show button, and the pick`, (await page.locator("[data-sheet-show]").isVisible()) && !(await page.locator(SHEET).isVisible()) && (await layersAre(page, 1)));
        await page.locator("[data-sheet-show]").click();
        check(`sheet ${width}x${height}: Show brings it back as it was`, (await page.locator(CARD).isVisible()) && (await page.locator("[data-sheet-show]").count()) === 0);
        check(`sheet ${width}x${height}: no page or console error`, problems.length === 0, problems.slice(0, 2).join(" | "));
        await close();
      }
      const { page, close } = await open("/?fixture=1", { viewport: { width: 1280, height: 800 } });
      await page.locator("[data-sheet-hide]").click();
      await page.reload();
      await page.locator(`${SHEET}[data-sheet='docked']`).waitFor({ timeout: 60_000 });
      check("sheet: a hidden panel is not remembered", await page.locator(SHEET).isVisible());
      // Turned on its side with a height: no entry is left behind, and upright again it is where it was.
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator(`${SHEET}[data-height]`).waitFor();
      await sheetTo(page, "half");
      const raised = await layersAre(page, 1);
      await page.setViewportSize({ width: 844, height: 390 });
      check("sheet: a raised Sheet docked leaves Back nothing to lower", raised && (await layersAre(page, 0)) && (await heightOf(page)) === null);
      await close();
    },

    /** Without a pointer, and with a screen reader: where the focus goes, and the names. */
    async access() {
      const { page, problems, close } = await open();
      const at = () => page.evaluate(() => { const el = document.activeElement; return el === document.body ? "body" : (el.getAttribute("aria-label") ?? el.id ?? "") || el.textContent.trim(); });
      const focusIs = (what) => waitForTruthy(page, `(() => { const el = document.activeElement; return (el.getAttribute("aria-label") || el.id || el.textContent.trim()) === ${JSON.stringify(what)}; })()`, 5_000).then(() => true, () => false);
      const holds = (selector) => waitForTruthy(page, `document.activeElement.matches(${JSON.stringify(selector)})`, 5_000).then(() => true, () => false);
      check("sheet: the Sheet and its handle are named", (await page.locator(SHEET).getAttribute("aria-label")) === "Sheet" && (await handleName(page)) === "Sheet height: Tucked" && (await page.locator(HANDLE).evaluate((el) => el.tagName)) === "BUTTON");
      await page.keyboard.press("Tab");
      const seen = [];
      for (let i = 0; i < 12; i++) {
        seen.push(await at());
        await page.keyboard.press("Tab");
      }
      check("sheet: Tucked, the keyboard finds the bar, the handle and the row's button, and nothing that is hidden", seen.includes("Menu") && seen.includes("Sheet height: Tucked") && seen.includes("Movements") && !seen.some((s) => /^(column-tab|Orbit|Share this view)/.test(s)), seen.join(", "));
      await page.locator(MENU).focus();
      await page.keyboard.press("Enter");
      check("sheet: the menu opened by keyboard has the focus on its title", await focusIs("Menu") && (await page.evaluate(() => document.activeElement.tagName)) === "H2");
      await page.keyboard.press("Escape");
      check("sheet: ... and gives it back to its button", (await page.evaluate(() => document.activeElement.matches("[data-open-menu]"))) || (await waitForTruthy(page, `document.activeElement.matches("[data-open-menu]")`, 3_000).then(() => true, () => false)));
      await sheetTo(page, "half");
      await page.locator(ROWS).nth(1).focus();
      await page.keyboard.press("Enter");
      const name = (await page.locator(`${CARD} h2`).innerText({ timeout: 10_000 })).trim();
      check("sheet: a row picked by keyboard gives the focus to the card's title", await focusIs(name), await at());
      await page.keyboard.press("Escape");
      await cardGoes(page);
      check("sheet: ... and gets it back as the card closes", await holds("#movements-rows button[data-row]"), await at());
      await page.locator("#column-tab-movements").focus();
      await page.keyboard.press("Escape");
      check("sheet: tucked under the focus, it goes to the handle", (await heightIs(page, "tucked")) && (await focusIs("Sheet height: Tucked")), await at());
      await page.getByRole("button", { name: "Movements", exact: true }).focus();
      await page.keyboard.press("Enter");
      check("sheet: a button that goes as it raises the Sheet leaves the focus on the title", (await heightIs(page, "half")) && (await focusIs("ATL Live")), await at());
      await page.locator(MENU).focus();
      await page.keyboard.press("Enter");
      await focusIs("Menu");
      await page.locator(HANDLE).focus();
      await page.keyboard.press("ArrowDown");
      await page.locator("section[aria-label='Menu']").waitFor({ state: "detached", timeout: 10_000 });
      await sleep(1000);
      check("sheet: the menu closed by the handle leaves the focus there", await holds("[data-sheet-handle]"), await at());
      await page.locator(SEARCH).focus();
      await page.keyboard.press("Enter");
      await searchFor(page, "DAL524");
      await page.locator("#atc-search-list [role='option']").first().waitFor({ timeout: 5_000 });
      await page.keyboard.press("Enter");
      check("sheet: a flight found by search gives the focus to its card's title", await focusIs("DAL524"), await at());
      check("sheet: the model keeps the focus a tap on it took, as the card closes", await (async () => { await page.locator("[role='application']").focus(); await page.keyboard.press("Escape"); await cardGoes(page); return page.evaluate(() => document.activeElement.getAttribute("role") === "application"); })());
      check("sheet: no page or console error", problems.length === 0, problems.slice(0, 2).join(" | "));
      await close();
      const wide = await open("/?fixture=1", { viewport: { width: 1280, height: 800 } });
      await wide.page.locator("[data-sheet-hide]").focus();
      await wide.page.keyboard.press("Enter");
      const shown = await waitForTruthy(wide.page, `document.activeElement.matches("[data-sheet-show]")`, 3_000).then(() => true, () => false);
      await wide.page.keyboard.press("Enter");
      check("sheet: Hide gives the focus to Show, and Show to Hide", shown && (await waitForTruthy(wide.page, `document.activeElement.matches("[data-sheet-hide]")`, 3_000).then(() => true, () => false)));
      await wide.close();
    },

    /** The World map with nothing picked: the airports in view. */
    async airports() {
      for (const [name, options] of [["390x844", PHONE], ["1280x800", { viewport: { width: 1280, height: 800 } }]]) {
        const { page, problems, close } = await open("/?fixture=1#map=7/33.6/-84.4", { ...options, reducedMotion: "no-preference" });
        await page.evaluate(`(${GLOBE}.map.jumpTo({ center: [-95, 36], zoom: 4 }), 0)`);
        await page.locator("[data-airports] li").nth(10).waitFor({ state: "attached", timeout: 20_000 });
        const pane = page.locator("section[aria-label='World map']");
        const read = () => pane.evaluate((el) => ({ title: el.querySelector("h2").textContent, sub: el.querySelector("h2 + p").textContent, rows: [...el.querySelectorAll("[data-airports] button")].map((b) => ({ code: b.firstChild.textContent, n: /([\d,]+) aircraft/.exec(b.textContent) ? Number(/([\d,]+) aircraft/.exec(b.textContent)[1].replace(",", "")) : -1 })) }));
        const wide = await read();
        check(`sheet ${name}: the map's title row counts the airports and the aircraft in view`, wide.title === `${wide.rows.length} airports` && /aircraft/.test(wide.sub), JSON.stringify({ title: wide.title, sub: wide.sub }));
        check(`sheet ${name}: its list is every airport in view, the busiest first`, wide.rows.length > 10 && wide.rows.some((r) => r.n > 0) && wide.rows.every((r, i) => !i || wide.rows[i - 1].n >= r.n), JSON.stringify(wide.rows.slice(0, 6)));
        if (options === PHONE) {
          await page.getByRole("button", { name: "Airports", exact: true }).click();
          check("sheet: Airports raises the list to Half", (await heightIs(page, "half")) && (await page.locator("[data-airports] button").first().isVisible()));
        }
        await page.evaluate(`(${GLOBE}.map.jumpTo({ center: [-97, 32.8], zoom: 8 }), 0)`);
        await sleep(1500);
        const near = await read();
        check(`sheet ${name}: the list follows the map`, near.rows.length > 0 && near.rows.length < wide.rows.length && near.rows.some((r) => r.code === "DFW"), JSON.stringify(near.rows));
        await page.locator("[data-airports] button", { hasText: "DFW" }).first().evaluate((el) => el.click());
        check(`sheet ${name}: a row flies there`, await page.locator(".atc-title", { hasText: "DFW" }).waitFor({ state: "attached", timeout: 60_000 }).then(() => true, () => false));
        check(`sheet ${name}: no page or console error`, problems.length === 0, problems.slice(0, 2).join(" | "));
        await close();
      }
    },

    /** The one notice strip under the top bar. */
    async notices() {
      for (const [name, options] of [["390x844", PHONE], ["1280x800", { viewport: { width: 1280, height: 800 } }]]) {
        for (const feed of ["stale", "offline"]) {
          const { page, problems, close } = await open(`/?fixture=1&feed=${feed}`, options);
          const strip = page.locator("[data-notice]");
          await strip.waitFor({ timeout: 10_000 }).catch(() => {});
          check(`sheet ${name}: a feed that is ${feed} is said under the top bar, as a status`, (await strip.count()) === 1 && (await strip.getAttribute("data-notice")) === "feed" && (await page.locator("[role='status'] [data-notice]").count()) === 1);
          const under = await strip.evaluate((el) => Math.round(el.getBoundingClientRect().top - document.querySelector("[data-top-bar]").getBoundingClientRect().bottom));
          const button = await strip.getByRole("button", { name: "Dismiss" }).boundingBox();
          check(`sheet ${name}: ... 8 px under it, with a 44 px button to dismiss it`, under === 8 && button.width >= 44 && button.height >= 44, `${under} ${JSON.stringify(button)}`);
          if (options === PHONE) {
            await sheetTo(page, "full");
            check("sheet: Full stops short of the notice", (await top(page)) >= (await bottomOf(page, "[data-notice]")) + 15);
            await sheetTo(page, "tucked");
          }
          await strip.getByRole("button", { name: "Dismiss" }).click();
          await sleep(1500);
          check(`sheet ${name}: dismissed, it stays gone while it is still so`, (await strip.count()) === 0);
          check(`sheet ${name}: no page or console error`, problems.length === 0, problems.slice(0, 2).join(" | "));
          await close();
        }
      }
      // The most urgent of two: alerts on, a script says an aircraft squawks 7700 while the feed is late.
      const quiet = await open();
      check("sheet: with nothing to say there is no strip, and its status region waits", (await quiet.page.locator("[data-notice]").count()) === 0 && (await quiet.page.locator("[data-top-chrome] [role='status']").count()) === 1);
      await quiet.close();
      const urgent = await browser.newContext({ ...PHONE, reducedMotion: "reduce", permissions: ["notifications"] });
      const page = await urgent.newPage();
      await page.addInitScript(() => {
        window.Notification = Object.assign(function () {}, { permission: "granted", requestPermission: async () => "granted" });
        localStorage.setItem("atc-alerts", "on");
      });
      await page.goto(`${base}/?fixture=1&feed=offline&alerts=emergency`);
      const kind = () => page.locator("[data-notice]").first().getAttribute("data-notice", { timeout: 2_000 }).catch(() => null);
      const said = await waitForTruthy(page, `document.querySelector("[data-notice]")?.dataset.notice === "emergency"`, 30_000).then(() => true, () => false);
      check("sheet: an emergency stands before an offline feed", said, `${await kind()}`);
      await page.locator("[data-notice] button").click();
      check("sheet: ... and the feed's notice is under it once that is dismissed", (await kind()) === "feed", `${await kind()}`);
      check("sheet: ... with the focus on the button that dismisses it", await page.evaluate(() => document.activeElement.matches("[data-notice] button")));
      await page.keyboard.press("Enter");
      check("sheet: ... and the last one dismissed leaves it on the menu's button", (await waitForTruthy(page, `!document.querySelector("[data-notice]") && document.activeElement.matches("[data-open-menu]")`, 5_000).then(() => true, () => false)));
      await urgent.close();
    },

    /** What a layer over the Sheet, a hidden panel and a followed flight leave the reader with. */
    async kept() {
      const { page, close } = await open();
      const gaps = await page.locator(HANDLE).evaluate((el) => {
        const r = el.getBoundingClientRect();
        const miss = [];
        for (let y = r.top + 1; y < r.bottom; y += 2) if (!el.contains(document.elementFromPoint((r.left + r.right) / 2, y))) miss.push(Math.round(y - r.top));
        return { height: r.height, miss };
      });
      check("sheet: all of the handle's 44 px takes a press", gaps.height >= 44 && gaps.miss.length === 0, JSON.stringify(gaps));
      await sheetTo(page, "full");
      const more = page.locator("button[aria-controls='movements-rows']");
      await more.evaluate((el) => el.click());
      await openMenu(page);
      await page.touchscreen.tap(EMPTY.x, 90);
      check("sheet: a tap on the map with the menu over a raised Sheet closes it and tucks the Sheet", (await page.locator("section[aria-label='Menu']").waitFor({ state: "detached", timeout: 5_000 }).then(() => true, () => false)) && (await heightIs(page, "tucked")), await heightOf(page));
      check("sheet: the movements stay unfolded", (await more.getAttribute("aria-expanded")) === "true");
      await sheetTo(page, "half");
      await press(page, "#column-tab-board");
      await openMenu(page);
      await closeMenu(page);
      check("sheet: the menu opened and closed leaves the tab it was on", (await page.locator("#column-tab-board").getAttribute("aria-selected")) === "true");
      await press(page, "#column-tab-movements");
      await pickRow(page, 1);
      await press(page, FOLLOW);
      await waitForTruthy(page, `document.querySelector(${JSON.stringify(FOLLOW)}).dataset.follow === "on"`, 5_000);
      await sheetTo(page, "full");
      const left = [];
      for (const selector of ["#column-tab-movements", "#column-tab-pulse", "#column-tab-board", ".counts", "[data-weather]"]) if (!(await page.locator(`${CARD} ${selector}`).isVisible())) left.push(selector);
      check("sheet: following, the movements, Pulse, Board, counts and wind are under the card", left.length === 0, left.join(", "));
      await close();
      const wide = await open("/?fixture=1", { viewport: { width: 1280, height: 800 } });
      await openMenu(wide.page);
      await wide.page.locator("[data-sheet-hide]").click();
      check("sheet: Hide closes the menu with the panel, and its entry", await layersAre(wide.page, 0));
      await wide.page.locator(MENU).click();
      check("sheet: ... so the menu's button opens it at once", await wide.page.locator("section[aria-label='Menu']").waitFor({ timeout: 5_000 }).then(() => true, () => false));
      await wide.close();
      const map = await open("/?fixture=1#map=7/33.6/-84.4");
      await stubFlight(map.context);
      await selectOnMap(map.page, HEX, { forgetRoute: CALLSIGN });
      await press(map.page, `${CARD} [data-follow]`);
      await map.page.locator("section[aria-label^='Followed flight']").waitFor({ timeout: 30_000 });
      const id = await map.page.evaluate(`${GLOBE}.screenPoints().find((d) => d.id !== ${JSON.stringify(HEX)})?.id`);
      // Tucked first, then the pick and the tap back to back: the tap comes before the map's next draw tells the page of the pick, and still lets it go.
      await sheetTo(map.page, "tucked");
      await map.page.evaluate(`(${GLOBE}.select(${JSON.stringify(id)}), 0)`);
      await map.page.touchscreen.tap(60, 160);
      const letGo = await waitForTruthy(map.page, `${GLOBE}.selectedId === null`, 10_000).then(() => true, () => false);
      const journeys = await map.page.locator("section[aria-label^='Followed flight']").count();
      const near = await map.page.evaluate(`${GLOBE}.screenPoints().filter((d) => Math.hypot(d.x - 60, d.y - 160) < 60).map((d) => [d.id, Math.round(d.x), Math.round(d.y)])`);
      check("sheet: a tap on empty map lets go of another flight picked during a Journey, and keeps the Journey", letGo && journeys === 1, JSON.stringify({ id, letGo, selected: await map.page.evaluate(`${GLOBE}.selectedId`), journeys, height: await heightOf(map.page), near }));
      await map.close();
    },
  };
  const firstFlight = async () => {
    const { page, close } = await open();
    await pickRow(page, 1);
    const name = (await page.locator(`${CARD} h2`).innerText()).trim();
    await close();
    return name;
  };

  for (const [name, part] of Object.entries(PARTS)) {
    if (only && name !== only) continue;
    await part().catch((error) => check(`sheet: the ${name} checks ran`, false, String(error).slice(0, 300)));
  }
}

if (process.argv[1]?.endsWith("smoke-sheet.mjs")) {
  let failures = 0;
  const results = [];
  const check = (name, ok, detail = "") => {
    results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
    console.log(results.at(-1));
    if (!ok) failures++;
  };
  const browser = await launchChrome({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  try {
    await sheetChecks({ browser, base: process.env.SMOKE_URL ?? "http://localhost:3133", check, only: process.argv[2] });
  } catch (error) {
    check("sheet run completed", false, String(error));
  } finally {
    await browser.close();
  }
  console.log(`\n${results.length - failures}/${results.length} checks passed`);
  process.exit(failures ? 1 : 0);
}
