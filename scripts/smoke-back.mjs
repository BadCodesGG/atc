/**
 * Smoke checks for Back, Escape and the address, on the frozen fixture at a phone's size: each open layer (search,
 * a menu or a picker, a picked flight's card, the open list) is one entry that Back and Escape both close, and
 * neither moves the map, changes the address, ends a Journey or, for Escape, leaves the site. What the page writes
 * in the address outlives the router's refresh. scripts/smoke.mjs runs them with the rest; on their own, against a
 * server already running, all of them or one part (a name in PARTS):
 *
 *   SMOKE_URL=http://localhost:3133 node scripts/smoke-back.mjs [part]
 */

import { launchChrome } from "./lib/chrome.mjs";
import { fiber, GLOBE, selectOnMap, sleep, waitForTruthy } from "./lib/page.mjs";

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const MAP = "/?fixture=1#map=7/32.3/-97.1";
/** AAL972, in the air over Texas in the fixture's sky. */
const HEX = "adacfd";
const CALLSIGN = "AAL972";
const SCENE = fiber("c.composer && c.renderer", { from: "[role='application']" });
const JOURNEY = fiber(`typeof c.stage === "string" && typeof c.hex === "string" && c.origin`);
/** How long a layer, a traversal or the router's refresh is given to settle, ms. */
const SETTLE = 700;

const CARD = "section[aria-label^='Selected flight']";
const TAB = "#column-tab-movements";
const PANEL = "#column-tabpanel";
const STYLES = "button[aria-controls='atc-map-style']";
const MENU = "#atc-map-style";
const shows = (page, selector) => page.locator(selector).locator("visible=true").count().then((n) => n > 0);
const expanded = (page, selector) => page.locator(selector).locator("visible=true").first().getAttribute("aria-expanded").then((v) => v === "true");
const tap = (page, selector) => page.locator(selector).locator("visible=true").first().click();
const evaluate = (page, expression) => page.evaluate(expression).catch(() => null);

/** Search, the menus and the pickers: the control that opens each, and whether it is open. */
const overlay = (button, open = (page) => tap(page, button)) => ({ button, open, isOpen: (page) => expanded(page, button).catch(() => false) });
const OVER = {
  search: overlay("#atc-search", (page) => page.locator("#atc-search").fill("DAL")),
  filters: overlay("button[aria-label^='Filters']"),
  alerts: overlay("[data-alerts] > button"),
  "the airport picker": overlay("button[aria-haspopup='listbox']"),
  share: overlay("button[aria-label='Share this view']"),
  "the map style menu": overlay(STYLES),
};

/** The map's centre, zoom, bearing and pitch, to the last digit. */
const viewOf = (page) => evaluate(page, `(() => { const m = ${GLOBE}.map; return JSON.stringify([m.getCenter().lng, m.getCenter().lat, m.getZoom(), m.getBearing(), m.getPitch()]); })()`);
const centreOf = (page) => evaluate(page, `(() => { const c = ${GLOBE}.map.getCenter(); return [c.lng, c.lat]; })()`).then((c) => c ?? [0, 0]);
const pan = async (page) => {
  await page.evaluate(`(${GLOBE}.map.panBy([130, 70], { duration: 0 }), 0)`);
  await sleep(SETTLE);
};
const addressOf = (page) => evaluate(page, "location.pathname + location.search + location.hash");
/** How many layers the entry the browser is on was made for. */
const depthOf = (page) => evaluate(page, "history.state?.atcLayers ?? 0");
const onSite = (page, base) => page.url().startsWith(base);
const back = async (page) => {
  await page.goBack({ waitUntil: "commit", timeout: 5_000 }).catch(() => {});
  await sleep(SETTLE);
};
const forward = async (page) => {
  await page.goForward({ waitUntil: "commit", timeout: 5_000 }).catch(() => {});
  await sleep(SETTLE);
};
const escape = async (page) => {
  await page.keyboard.press("Escape");
  await sleep(SETTLE);
};
const refresh = async (page) => {
  const answered = page.waitForResponse((r) => r.url().includes("_rsc="), { timeout: 15_000 });
  await page.evaluate("window.next.router.refresh()");
  await answered.catch(() => {});
  await sleep(SETTLE);
};
const BOTH = [
  ["Back", back],
  ["Escape", escape],
];

export async function backChecks({ browser, base, check, only }) {
  /** A page of its own, come to from about:blank: the page Back leaves the site for. */
  const open = async (path, before = async () => {}) => {
    const context = await browser.newContext(PHONE);
    const page = await context.newPage();
    const problems = [];
    page.on("pageerror", (e) => problems.push(String(e)));
    await before(page);
    await page.goto("about:blank");
    await page.goto(`${base}${path}`);
    if (path.includes("#map=")) {
      await page.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
      await waitForTruthy(page, `!!${GLOBE}`, 60_000);
    } else await waitForTruthy(page, `!!${SCENE} && !!document.querySelector("${CARD} h2")`, 60_000);
    await sleep(2500);
    // Gone if the page is loaded again.
    await page.evaluate("(window.__same = true, 0)");
    return { page, problems, close: () => context.close() };
  };
  /** Back with nothing open: the site is left, as it is today. */
  const leaves = async (page, name) => {
    await back(page);
    check(`back: ${name}, Back leaves the site`, page.url() === "about:blank", page.url());
  };
  const cardName = (page) => page.locator(`${CARD} h2`).first().innerText({ timeout: 2_000 }).then((t) => t.trim(), () => null);
  /** The Diorama's list opened and a row picked that is not the featured flight, whose card shows with none picked. */
  const pickFromList = async (page, featured) => {
    if (!(await shows(page, PANEL))) await tap(page, TAB);
    const rows = page.locator("#movements-rows button");
    for (let i = 0; i < 4; i++) {
      if (!(await shows(page, PANEL))) await tap(page, TAB);
      await rows.nth(i).click();
      await sleep(SETTLE);
      const name = await cardName(page);
      if (name !== featured) return name;
    }
    throw new Error("no row but the featured flight's");
  };

  const PARTS = {
    /** The refresh, pan and Back of the refresh-undo bug: every write outlives a refresh, and Back is no step back in the map. */
    async refresh() {
      const { page, problems, close } = await open(MAP);
      await page.evaluate(`(window.__globe = ${GLOBE}, 0)`);
      await OVER.filters.open(page);
      await sleep(SETTLE);
      check("back: a menu opened adds one entry", (await depthOf(page)) === 1);
      await pan(page);
      const before = { view: await viewOf(page), address: await addressOf(page) };
      check("back: the pan is in the address", !before.address.endsWith(MAP.slice(1)), before.address);
      await refresh(page);
      check("back: the address the pan wrote outlives a refresh", (await addressOf(page)) === before.address, await addressOf(page));
      check("back: ... which makes nothing again", await evaluate(page, `window.__globe === ${GLOBE}`));
      await back(page);
      check("back: after a pan and a refresh, Back closes the layer and stays on the site", onSite(page, base) && !(await OVER.filters.isOpen(page)), page.url());
      check("back: ... leaves the map where it was, to the last digit", (await viewOf(page)) === before.view, `${before.view} ${await viewOf(page)}`);
      check("back: ... and the address", (await addressOf(page)) === before.address, await addressOf(page));
      if (!onSite(page, base)) return close();

      // Mid-ease: Back leaves the map to arrive where it was going.
      await OVER.filters.open(page);
      await sleep(SETTLE);
      const goal = await page.evaluate(`(() => { const m = ${GLOBE}.map; const c = m.getCenter(); const to = [c.lng + 0.6, c.lat]; m.easeTo({ center: to, duration: 2500 }); return to; })()`);
      await sleep(900);
      await back(page);
      await sleep(3500);
      const at = await centreOf(page);
      check("back: Back while the map is easing does not stop it", Math.abs(at[0] - goal[0]) < 1e-6 && Math.abs(at[1] - goal[1]) < 1e-6, JSON.stringify({ at, goal }));

      // The other writers, the map style and the filters, by the same refresh.
      await tap(page, STYLES);
      await page.locator(MENU).getByRole("button", { name: "Dark", exact: true }).click();
      await sleep(SETTLE);
      await OVER.filters.open(page);
      await page.locator("[aria-label='Filters']:not(button) button[aria-pressed]").first().click();
      await sleep(SETTLE);
      const styled = await addressOf(page);
      await refresh(page);
      check("back: a map style and a filter outlive a refresh, in the address", /theme=dark&\w+=/.test(styled) && (await addressOf(page)) === styled, `${styled} ${await addressOf(page)}`);
      check("back: ... with the same map", await evaluate(page, `window.__globe === ${GLOBE}`));
      await back(page);
      check("back: ... and Back keeps both", (await addressOf(page)) === styled && (await page.locator("main").getAttribute("data-theme")) === "dark", await addressOf(page));
      check("back: the page was not loaded again", await evaluate(page, "window.__same === true"));
      check("back: the map's page has no errors", problems.length === 0, problems.slice(0, 2).join(" | "));
      await leaves(page, "with every layer closed");
      await close();
    },

    /** Each of search, the menus and the pickers, by Back, by Escape and by its own control. */
    async over() {
      for (const [name, layer] of Object.entries(OVER)) {
        const { page, problems, close } = await open("/?fixture=1");
        const address = await addressOf(page);
        for (const [how, act] of BOTH) {
          await layer.open(page);
          await sleep(SETTLE);
          const was = await layer.isOpen(page);
          check(`back: ${name} open is one entry`, was && (await depthOf(page)) === 1);
          await act(page);
          check(`back: ${how} closes ${name}, and stays on the site at the same address`, was && onSite(page, base) && !(await layer.isOpen(page)) && (await addressOf(page)) === address, page.url());
          if (!onSite(page, base)) {
            await page.goto(`${base}/?fixture=1`);
            await sleep(6000);
            continue;
          }
          check(`back: ... and the focus is ${name === "search" ? "still in its box" : "back on its button"}`, await page.locator(layer.button).locator("visible=true").first().evaluate((el) => el === document.activeElement));
          if (name === "search") await page.locator("#atc-search").fill("");
        }
        // Closed by its own control, it leaves no entry behind.
        await layer.open(page);
        await sleep(SETTLE);
        const was = await layer.isOpen(page);
        await (name === "search" ? page.locator("#atc-search").fill("") : name === "the airport picker" ? page.keyboard.press("Tab") : tap(page, layer.button));
        await sleep(SETTLE);
        check(`back: ${name} closed by its own control leaves no entry`, was && !(await layer.isOpen(page)) && (await depthOf(page)) === 0 && (await evaluate(page, "history.state?.atcLayers")) === 0);
        check("back: the page was not loaded again, and has no errors", (await evaluate(page, "window.__same === true")) === true && problems.length === 0, problems.slice(0, 2).join(" | "));
        await leaves(page, `${name} closed`);
        await close();
      }
      // One gives its place to another at once.
      const { page, close } = await open("/?fixture=1");
      await OVER.filters.open(page);
      await page.locator("#atc-search").fill("DAL");
      await sleep(SETTLE);
      check("back: search opened over a menu takes its place and its entry", (await OVER.search.isOpen(page)) && !(await OVER.filters.isOpen(page)) && (await depthOf(page)) === 1);
      await back(page);
      check("back: ... and Back closes it", onSite(page, base) && !(await OVER.search.isOpen(page)));
      if (onSite(page, base)) {
        await page.locator("#atc-search").focus();
        await escape(page);
        check("back: Escape with the list closed clears the search box", (await page.locator("#atc-search").inputValue()) === "");
        // Closed and another opened before the browser has gone back for the first.
        await OVER.filters.open(page);
        await sleep(SETTLE);
        await page.evaluate(`(() => { document.querySelector("${OVER.filters.button}").click(); return new Promise((r) => setTimeout(r, 0)).then(() => { document.querySelector("${OVER.alerts.button}").click(); }); })()`);
        await sleep(SETTLE);
        check("back: a menu closed and another opened at once leave the second open, at one entry", (await OVER.alerts.isOpen(page)) && !(await OVER.filters.isOpen(page)) && (await depthOf(page)) === 1);
        await back(page);
        check("back: ... and Back closes it", onSite(page, base) && !(await OVER.alerts.isOpen(page)));
      }
      await leaves(page, "after them");
      await close();
    },

    /** The stand-ins for the Sheet: the open list, and a picked flight's card in the Diorama and on the map. */
    async sheet() {
      for (const [how, act] of BOTH) {
        const { page, close } = await open("/?fixture=1");
        const featured = await cardName(page);
        await tap(page, TAB);
        await sleep(SETTLE);
        const was = await shows(page, PANEL);
        check("back: the open list is one entry", was && (await depthOf(page)) === 1);
        await act(page);
        check(`back: ${how} folds the open list`, was && onSite(page, base) && !(await shows(page, PANEL)));
        if (onSite(page, base)) {
          const picked = await pickFromList(page, featured);
          check("back: a row picked folds the list, and its card takes its entry", !(await shows(page, PANEL)) && (await depthOf(page)) === 1);
          await act(page);
          check(`back: ${how} lets go of a flight picked in the Diorama`, onSite(page, base) && (await cardName(page)) === featured, `${picked} then ${await cardName(page)}, ${featured} featured`);
        }
        await leaves(page, "then");
        await close();
      }
      // The list opened again over a card, which it stands over: the list first, then the card.
      for (const [how, act] of BOTH) {
        const { page, close } = await open("/?fixture=1");
        const featured = await cardName(page);
        const picked = await pickFromList(page, featured);
        await tap(page, TAB);
        await sleep(SETTLE);
        const was = await shows(page, PANEL);
        await act(page);
        check(`back: ${how} closes the list over a card, and keeps the card`, was && onSite(page, base) && !(await shows(page, PANEL)) && (await cardName(page)) === picked);
        await act(page);
        check("back: ... then the card", onSite(page, base) && (await cardName(page)) === featured);
        await leaves(page, "then");
        await close();
      }
      // Card, then a menu over it: one entry each, the last opened first.
      {
        const { page, close } = await open("/?fixture=1");
        const featured = await cardName(page);
        const picked = await pickFromList(page, featured);
        await OVER.filters.open(page);
        await sleep(SETTLE);
        check("back: a card and a menu are an entry each", (await depthOf(page)) === 2);
        await back(page);
        check("back: Back closes the menu and keeps the card", onSite(page, base) && !(await OVER.filters.isOpen(page)) && (await cardName(page)) === picked);
        await back(page);
        check("back: ... then the card", onSite(page, base) && (await cardName(page)) === featured);
        await leaves(page, "then");
        await close();
      }
      for (const [how, act] of BOTH) {
        const { page, close } = await open(MAP);
        await selectOnMap(page, HEX);
        await sleep(2500);
        const view = await viewOf(page);
        const was = await shows(page, CARD);
        check("back: a flight picked on the map is one entry", was && (await depthOf(page)) === 1);
        await act(page);
        check(`back: ${how} closes a flight's card on the map, and the map stays`, was && onSite(page, base) && !(await shows(page, CARD)) && (await viewOf(page)) === view);
        await leaves(page, "with the card closed");
        await close();
      }
    },

    /** Forward to where a layer was opens nothing again, and is undone. */
    async forward() {
      for (const dropped of [false, true]) {
        const { page, close } = await open(MAP);
        await OVER.filters.open(page);
        await sleep(SETTLE);
        if (dropped) {
          await refresh(page);
          check("back: the refresh did take the depth from the entry", (await evaluate(page, "history.state?.atcLayers === undefined")) === true);
        }
        await back(page);
        if (onSite(page, base)) await pan(page);
        const before = { view: await viewOf(page), address: await addressOf(page) };
        await forward(page);
        const name = dropped ? "Forward to an entry a refresh took the depth from" : "Forward";
        check(`back: ${name} opens nothing again`, before.view !== null && onSite(page, base) && !(await OVER.filters.isOpen(page)));
        check("back: ... and moves neither the map nor the address", before.view !== null && (await viewOf(page)) === before.view && (await addressOf(page)) === before.address, await addressOf(page));
        await leaves(page, `after ${name}`);
        await close();
      }
    },

    /** A followed flight, on the map in its Journey and in the Diorama: neither Back nor Escape ends it. */
    async follow() {
      const hex = "a37fb0";
      {
        const { page, close } = await open("/?fixture=1#map=7/33.6/-84.4", async (p) => {
          const started = Date.now() / 1000;
          await p.route(`**/api/hex/${hex}`, (r) => {
            const time = Date.now() / 1000;
            return r.fulfill({ json: { hex, time, aircraft: { id: hex, callsign: "JBU1897", typeCode: "A320", military: false, latitude: 33.7, longitude: -85.4 - (time - started) * 0.0021, altitudeFt: 11000, onGround: false, groundSpeedKt: 420, trackDeg: 270, verticalRateFpm: 800 } } });
          });
          await p.route("**/api/flight/JBU1897", (r) => r.fulfill({ json: { callsign: "JBU1897", route: null } }));
        });
        await selectOnMap(page, hex, { forgetRoute: "JBU1897" });
        await page.getByRole("button", { name: "Follow this flight" }).locator("visible=true").first().click();
        await page.locator("[data-journey]").first().waitFor({ timeout: 30_000 });
        await sleep(6000);
        check("back: a followed flight's card is no entry", (await depthOf(page)) === 0);
        const riding = async () => (await evaluate(page, `(() => { const j = ${JOURNEY}; return j && j.hex === "${hex}" ? j.stage : null; })()`)) === "map";
        await page.evaluate(`(() => { const m = ${GLOBE}.map; window.__moves = []; m.on("move", () => window.__moves.push([m.getZoom(), m.getPitch() / 10, m.getCenter().lng, m.getCenter().lat])); })()`);
        for (const [how, act] of BOTH) {
          await OVER.filters.open(page);
          await sleep(SETTLE);
          const was = await OVER.filters.isOpen(page);
          await evaluate(page, "(window.__moves.length = 0, 0)");
          await act(page);
          const moves = (await evaluate(page, "window.__moves")) ?? [];
          const jump = Math.max(0, ...moves.slice(1).flatMap((s, i) => s.map((v, k) => Math.abs(v - moves[i][k]))));
          check(`back: ${how} closes a menu over a Journey and keeps it on its flight`, was && onSite(page, base) && !(await OVER.filters.isOpen(page)) && (await riding()));
          check("back: ... with no jump of the map", moves.length > 3 && jump < 0.02, `${moves.length} moves, the largest ${jump.toFixed(4)}`);
          if (!onSite(page, base)) return close();
        }
        await escape(page);
        check("back: Escape with nothing open keeps the Journey", await riding());
        await page.evaluate(`(() => { const g = ${GLOBE}; const other = g.drawn.find((f) => f.properties.id !== "${hex}"); g.select(other.properties.id); })()`);
        await sleep(SETTLE);
        check("back: another flight picked during a Journey shows no card, and is no entry", (await depthOf(page)) === 0 && (await riding()));
        await leaves(page, "with a Journey and nothing open");
        await close();
      }
      {
        const { page, close } = await open("/?fixture=1");
        await pickFromList(page, await cardName(page));
        const follow = page.locator(CARD).getByRole("button", { name: "Follow this flight" }).locator("visible=true").first();
        const on = () => follow.getAttribute("aria-pressed", { timeout: 2_000 }).then((v) => v === "true", () => false);
        await follow.click();
        // The page learns of it from the Diorama's next frames, which software GL draws slowly.
        await waitForTruthy(page, "history.state?.atcLayers === 0", 5_000).catch(() => {});
        check("back: following the picked flight takes its card's entry away", (await on()) && (await evaluate(page, "history.state?.atcLayers")) === 0);
        for (const [how, act] of BOTH) {
          await OVER.filters.open(page);
          await sleep(SETTLE);
          const was = await OVER.filters.isOpen(page);
          await act(page);
          check(`back: ${how} closes a menu and keeps the Diorama's follow`, was && onSite(page, base) && !(await OVER.filters.isOpen(page)) && (await on()));
          if (!onSite(page, base)) return close();
        }
        await escape(page);
        check("back: Escape with nothing open keeps the follow", await on());
        await close();
      }
    },

    /** Escape alone: a Diorama camera goes back to Orbit once no layer is left, and the site is never left. */
    async escape() {
      const { page, close } = await open("/?fixture=1");
      const featured = await cardName(page);
      const named = () => page.locator(STYLES).getAttribute("aria-label");
      const drone = async () => {
        await tap(page, STYLES);
        await page.locator(MENU).getByRole("button", { name: "Drone", exact: true }).click();
        await sleep(2500);
      };
      await drone();
      await OVER.filters.open(page);
      await sleep(SETTLE);
      await escape(page);
      check("back: Escape closes a menu first and keeps Drone", !(await OVER.filters.isOpen(page)) && (await named()).includes("Drone"), await named());
      await escape(page);
      await sleep(1500);
      check("back: Escape with nothing open returns Drone to Orbit", (await named()).includes("Orbit"), await named());
      // Picked, then Drone: the card first, as Back closes it, then the camera.
      await pickFromList(page, featured);
      await drone();
      check("back: Drone is on over a picked flight", (await named()).includes("Drone"));
      await escape(page);
      check("back: Escape lets go of the picked flight first", (await cardName(page)) === featured);
      await escape(page);
      await sleep(1500);
      check("back: ... and then returns to Orbit", (await named()).includes("Orbit"), await named());
      const entries = await page.evaluate("history.length");
      for (let i = 0; i < 4; i++) await page.keyboard.press("Escape");
      await sleep(SETTLE);
      check("back: Escape never leaves the site, nor adds an entry", onSite(page, base) && (await page.evaluate("history.length")) === entries && (await page.evaluate("window.__same === true")));
      // A row of Escapes over open layers closes them and stops there.
      await pickFromList(page, featured);
      await OVER.filters.open(page);
      await sleep(SETTLE);
      for (let i = 0; i < 5; i++) await page.keyboard.press("Escape");
      await sleep(SETTLE);
      check("back: a row of Escapes closes every layer and stays on the site", onSite(page, base) && !(await OVER.filters.isOpen(page)) && (await cardName(page)) === featured);
      await leaves(page, "after them");
      await close();
    },

    /** A shared link, gone straight Back from: the page it was come from, with no entry of ours on the way. */
    async link() {
      const first = await open("/?fixture=1");
      const flight = await pickFromList(first.page, await cardName(first.page));
      await first.close();
      for (const [name, path, shown] of [
        ["the Diorama's flight", `/?fixture=1&flight=${flight}`, flight],
        ["the map's flight", `/?fixture=1&flight=${CALLSIGN}#map=7/32.3/-97.1`, CALLSIGN],
        ["a map view", MAP, null],
        ["an airport and a map style", "/?fixture=1&airport=dfw&theme=dark", null],
        ["a camera", "/?fixture=1&camera=orbit", null],
      ]) {
        const { page, close } = await open(path);
        if (shown) await waitForTruthy(page, `document.querySelector("${CARD} h2")?.textContent.trim() === "${shown}" && !location.search.includes("flight=")`, 30_000).catch(() => {});
        await sleep(1500);
        const length = await page.evaluate("history.length");
        check(`back: a link to ${name} adds no entry`, length === 2 && (shown === null || (await cardName(page)) === shown), `${length} entries, ${await cardName(page)}`);
        check("back: ... and keeps the router's own state in its entry", await page.evaluate("history.state?.__NA === true"));
        await leaves(page, `at a link to ${name}`);
        await close();
      }
      // The link's card is the page's own: Escape still lets go of it, and goes nowhere.
      const { page, close } = await open(`/?fixture=1&flight=${CALLSIGN}#map=7/32.3/-97.1`);
      await page.locator(CARD).locator("visible=true").first().waitFor({ timeout: 30_000 }).catch(() => {});
      const was = await shows(page, CARD);
      await escape(page);
      check("back: Escape lets go of a link's flight, and stays on the site", was && onSite(page, base) && !(await shows(page, CARD)));
      await leaves(page, "then");
      await close();
      // A link's camera, taken up before the router listens: the entry is still the router's, so Back does not load the page again.
      const camera = await open("/?fixture=1&camera=orbit");
      await OVER.filters.open(camera.page);
      await sleep(SETTLE);
      await back(camera.page);
      check("back: Back over a link's own entry does not load the page again", onSite(camera.page, base) && !(await OVER.filters.isOpen(camera.page)) && (await evaluate(camera.page, "window.__same === true")) === true);
      await camera.close();
    },

    /** Entries from before: a reload with a layer open, an airport switched under one, and an address edited by hand. */
    async entries() {
      {
        const { page, close } = await open(MAP);
        await OVER.filters.open(page);
        await sleep(SETTLE);
        await pan(page);
        const address = await addressOf(page);
        await page.reload();
        await page.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
        await sleep(3000);
        check("back: a reload with a layer open opens on the same address", (await addressOf(page)) === address, `${address} ${await addressOf(page)}`);
        await leaves(page, "after a reload with a layer open");
        await close();
      }
      {
        const { page, close } = await open("/?fixture=1");
        await pickFromList(page, await cardName(page));
        await OVER["the airport picker"].open(page);
        await page.getByRole("combobox").locator("visible=true").last().fill("dfw");
        await page.keyboard.press("Enter");
        await sleep(6000);
        check("back: another airport closes the card and the picker, with no entry left and its own address", (await addressOf(page)).includes("airport=dfw") && (await evaluate(page, "history.state?.atcLayers")) === 0, await addressOf(page));
        await leaves(page, "at another airport");
        await close();
      }
      {
        const { page, close } = await open(MAP);
        await page.evaluate("(location.hash = '#map=7/33.6/-84.4', 0)");
        await sleep(SETTLE);
        const at = await centreOf(page);
        check("back: an address edited by hand still takes the map there", Math.hypot(at[0] + 84.4, at[1] - 33.6) < 0.01, String(at));
        await back(page);
        const from = await centreOf(page);
        check("back: ... and Back takes it back, as today", Math.hypot(from[0] + 97.1, from[1] - 32.3) < 0.01, String(from));
        await close();
      }
    },
  };

  for (const [name, part] of Object.entries(PARTS)) {
    if (only && name !== only) continue;
    await part().catch((error) => check(`back: the ${name} checks ran`, false, String(error).slice(0, 300)));
  }
}

if (process.argv[1]?.endsWith("smoke-back.mjs")) {
  let failures = 0;
  const results = [];
  const check = (name, ok, detail = "") => {
    results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
    console.log(results.at(-1));
    if (!ok) failures++;
  };
  const browser = await launchChrome({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  try {
    await backChecks({ browser, base: process.env.SMOKE_URL ?? "http://localhost:3133", check, only: process.argv[2] });
  } catch (error) {
    check("back run completed", false, String(error));
  } finally {
    await browser.close();
  }
  console.log(`\n${results.length - failures}/${results.length} checks passed`);
  process.exit(failures ? 1 : 0);
}
