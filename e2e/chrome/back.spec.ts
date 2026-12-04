import type { Page } from "@playwright/test";
import { selectOnMap } from "../support/fiber";
import { CALLSIGN as JBU, HEX as JBU_HEX, stubEnRouteFlight } from "../support/stubs";
import { expect, test } from "../support/test";
import { addressOf, back, CAMERAS, CARD, depthOf, escape, forward, GLOBE, HANDLE, heightOf, JOURNEY, PHONE, SCENE, settled, settledView, sheetTo, steady, viewOf, waitForTruthy } from "./chrome";

/**
 * Back, Forward, Escape and the address (J18), on the frozen fixture at a phone's size: each open layer (search, a
 * menu or a picker, a picked flight's card, the Sheet's height) is one entry that Back and Escape both close, and
 * neither moves the map, changes the address, ends a Journey or, for Escape, leaves the site. What the page writes in
 * the address outlives the router's refresh. Ported from scripts/smoke-back.mjs, a test per part. Each page is come
 * to from about:blank, the page Back leaves the site for; none adds fps=hold (no 3D camera is ridden here).
 */

const MAP = "/?fixture=1#map=7/32.3/-97.1";
/** AAL972, in the air over Texas in the fixture's sky. */
const HEX = "adacfd";
const CALLSIGN = "AAL972";

const shows = (page: Page, selector: string) => page.locator(selector).locator("visible=true").count().then((n) => n > 0);
const expanded = (page: Page, selector: string) => page.locator(selector).locator("visible=true").first().getAttribute("aria-expanded").then((v) => v === "true");
const tap = (page: Page, selector: string) => page.locator(selector).locator("visible=true").first().click();
const evaluate = (page: Page, expression: string) => page.evaluate(expression).catch(() => null);

interface Layer {
  button: string;
  open: (page: Page) => Promise<void>;
  isOpen: (page: Page) => Promise<boolean>;
}
const overlay = (button: string, open = (page: Page) => tap(page, button), isOpen = (page: Page) => expanded(page, button).catch(() => false)): Layer => ({ button, open, isOpen });
/** Search, the menus and the pickers: the control that opens each, and whether it is open. */
const OVER: Record<string, Layer> = {
  search: overlay(
    "[data-open-search]",
    async (page) => {
      await tap(page, "[data-open-search]");
      await page.locator("#atc-search").fill("DAL");
    },
    (page) => shows(page, "#atc-search"),
  ),
  menu: overlay("[data-open-menu]"),
  "the airport picker": overlay("button[aria-haspopup='listbox']"),
  share: overlay("button[aria-label='Share this view']"),
};
/** The Sheet raised to Half, where it is Tucked. */
const raise = async (page: Page) => {
  if ((await heightOf(page)) === "tucked") await sheetTo(page, "half");
};
const centreOf = async (page: Page) => ((await evaluate(page, `(() => { const c = ${GLOBE}.map.getCenter(); return [c.lng, c.lat]; })()`)) as number[] | null) ?? [0, 0];
const pan = async (page: Page) => {
  await page.evaluate(`(${GLOBE}.map.panBy([130, 70], { duration: 0 }), 0)`);
  await settled(page);
};
const refresh = async (page: Page) => {
  const answered = page.waitForResponse((r) => r.url().includes("_rsc="), { timeout: 15_000 });
  await page.evaluate("window.next.router.refresh()");
  await answered.catch(() => {});
  await settled(page);
};
const BOTH: [string, (page: Page) => Promise<void>][] = [
  ["Back", back],
  ["Escape", escape],
];
/** No card shows: the Diorama drops it with its next frame, which software GL draws slowly. */
const gone = (page: Page) => page.locator(CARD).waitFor({ state: "detached", timeout: 5_000 }).then(() => true, () => false);
const cardName = (page: Page) => page.locator(`${CARD} h2`).first().innerText({ timeout: 2_000 }).then((t) => t.trim(), () => null);
/** The Sheet raised and a row of its list picked. */
const pickFromList = async (page: Page) => {
  await raise(page);
  await page.locator("#movements-rows button").first().click();
  await waitForTruthy(page, `!!document.querySelector("${CARD} h2")`, 10_000);
  await settled(page);
  return cardName(page);
};

test.use({ ...PHONE });

test.describe("Back, Forward, Escape and the address", () => {
  let base = "";
  const onSite = (page: Page) => page.url().startsWith(base);
  /** The page at `path`, come to from about:blank. */
  const open = async (page: Page, path: string) => {
    await page.goto("about:blank");
    await page.goto(`${base}${path}`);
    if (path.includes("#map=")) {
      await page.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
      await waitForTruthy(page, `!!${GLOBE}`, 60_000);
    } else await waitForTruthy(page, `!!${SCENE} && !!document.querySelector("#movements-rows li")`, 60_000);
    // The chrome at rest and, once the map is made, its view still: what the checks after compare against.
    await settled(page, 30_000);
    if (await evaluate(page, `!!${GLOBE}`)) await settledView(page);
    // Gone if the page is loaded again.
    await page.evaluate("(window.__same = true, 0)");
  };
  /** Back with nothing open: the site is left, as it is today. */
  const leaves = async (page: Page, name: string) => {
    await back(page);
    expect.soft(page.url(), `${name}, Back leaves the site`).toBe("about:blank");
  };

  test.beforeEach(({ baseURL, app }) => {
    void app;
    base = baseURL!;
  });

  test("refresh: every write outlives the router's refresh, and Back is no step back in the map", async ({ page }) => {
    await open(page, MAP);
    await page.evaluate(`(window.__globe = ${GLOBE}, 0)`);
    await OVER.menu.open(page);
    await settled(page);
    expect.soft(await depthOf(page), "a menu opened adds one entry").toBe(1);
    await pan(page);
    const before = { view: await viewOf(page), address: await addressOf(page) };
    expect.soft(before.address.endsWith(MAP.slice(1)), `the pan is in the address: ${before.address}`).toBe(false);
    await refresh(page);
    expect.soft(await addressOf(page), "the address the pan wrote outlives a refresh").toBe(before.address);
    expect.soft(await evaluate(page, `window.__globe === ${GLOBE}`), "... which makes nothing again").toBe(true);
    await back(page);
    expect(onSite(page) && !(await OVER.menu.isOpen(page)), `after a pan and a refresh, Back closes the layer and stays on the site: ${page.url()}`).toBe(true);
    expect.soft(await viewOf(page), "... leaves the map where it was, to the last digit").toBe(before.view);
    expect.soft(await addressOf(page), "... and the address").toBe(before.address);

    // Mid-ease: Back leaves the map to arrive where it was going.
    await OVER.menu.open(page);
    await settled(page);
    const goal = (await page.evaluate(`(() => { const m = ${GLOBE}.map; const c = m.getCenter(); const to = [c.lng + 0.6, c.lat]; m.easeTo({ center: to, duration: 2500 }); return to; })()`)) as number[];
    // Back pressed once the map is under way, a tenth of the way or more and not yet there.
    const start = goal[0] - 0.6;
    await expect.poll(async () => { const lng = (await centreOf(page))[0]; return lng - start > 0.06 && lng < goal[0] - 1e-6; }, { message: "the map is under way to its goal", timeout: 10_000, intervals: [50] }).toBe(true);
    await back(page);
    await expect
      .soft.poll(async () => { const at = await centreOf(page); return Math.abs(at[0] - goal[0]) < 1e-6 && Math.abs(at[1] - goal[1]) < 1e-6 ? true : JSON.stringify({ at, goal }); }, { message: "Back while the map is easing does not stop it", timeout: 15_000 })
      .toBe(true);

    // The other writers, the map style and the filters, by the same refresh.
    await OVER.menu.open(page);
    await page.getByRole("group", { name: "Map style" }).getByRole("button", { name: "Dark", exact: true }).click();
    await settled(page);
    await tap(page, "button[aria-label^='Filters']");
    await page.locator("[aria-label='Filters']:not(button) button[aria-pressed]").first().click();
    await settled(page);
    const styled = await addressOf(page);
    await refresh(page);
    expect.soft(/theme=dark&\w+=/.test(styled) && (await addressOf(page)) === styled, `a map style and a filter outlive a refresh, in the address: ${styled} ${await addressOf(page)}`).toBe(true);
    expect.soft(await evaluate(page, `window.__globe === ${GLOBE}`), "... with the same map").toBe(true);
    await back(page);
    expect.soft([await addressOf(page), await page.locator("main").getAttribute("data-theme")], "... and Back keeps both").toEqual([styled, "dark"]);
    expect.soft(await evaluate(page, "window.__same === true"), "the page was not loaded again").toBe(true);
    await leaves(page, "with every layer closed");
  });

  for (const [name, layer] of Object.entries(OVER)) {
    test(`over: ${name}, by Back, by Escape and by its own control`, async ({ page }) => {
      await open(page, "/?fixture=1");
      // The map, made after the model is drawn, writes its view once.
      await waitForTruthy(page, `!!${GLOBE} && location.hash.startsWith("#map=")`, 20_000).catch(() => {});
      const address = await addressOf(page);
      // Share is at the Sheet's foot, whose height is an entry of its own.
      if (name === "share") await raise(page);
      const under = (await depthOf(page))!;
      for (const [how, act] of BOTH) {
        await layer.open(page);
        await settled(page);
        const was = await layer.isOpen(page);
        expect.soft(was && (await depthOf(page)) === under + 1, `${name} open is one entry`).toBe(true);
        await act(page);
        expect(was && onSite(page) && !(await layer.isOpen(page)) && (await addressOf(page)) === address, `${how} closes ${name}, and stays on the site at the same address: ${await addressOf(page).catch(() => page.url())}, from ${address}`).toBe(true);
        expect.soft(await page.locator(layer.button).locator("visible=true").first().evaluate((el) => el === document.activeElement), "... and the focus is back on its button").toBe(true);
        if (name === "search") {
          await tap(page, layer.button);
          const cleared = await page.locator("#atc-search").evaluate((el: HTMLInputElement) => ({ value: el.value, focused: el === document.activeElement }));
          expect.soft(cleared.value === "" && cleared.focused, `closing search clears its box, which has the focus when opened again: ${JSON.stringify(cleared)}`).toBe(true);
          await escape(page);
        }
      }
      // Closed by its own control, it leaves no entry behind.
      await layer.open(page);
      await settled(page);
      const was = await layer.isOpen(page);
      await (name === "search" ? tap(page, "button[aria-label='Close']") : name === "the airport picker" ? page.keyboard.press("Tab") : tap(page, layer.button));
      await settled(page);
      expect.soft(was && !(await layer.isOpen(page)) && (await evaluate(page, "history.state?.atcLayers")) === under, `${name} closed by its own control leaves no entry`).toBe(true);
      if (under) await back(page);
      expect.soft(await evaluate(page, "window.__same === true"), "the page was not loaded again").toBe(true);
      await leaves(page, `${name} closed`);
    });
  }

  test("over: one gives its place to another at once", async ({ page }) => {
    await open(page, "/?fixture=1");
    await OVER.menu.open(page);
    await OVER.search.open(page);
    await settled(page);
    const placed = { search: await OVER.search.isOpen(page), menu: await OVER.menu.isOpen(page), depth: await depthOf(page) };
    expect.soft(placed.search && !placed.menu && placed.depth === 1, `search opened over a menu takes its place and its entry: ${JSON.stringify(placed)}`).toBe(true);
    await back(page);
    const searchClosed = { url: page.url(), search: await OVER.search.isOpen(page) };
    expect(onSite(page) && !searchClosed.search, `... and Back closes it: ${JSON.stringify(searchClosed)}`).toBe(true);
    // Closed and another opened before the browser has gone back for the first.
    await OVER.menu.open(page);
    await settled(page);
    await page.evaluate(`(() => { document.querySelector("${OVER.menu.button}").click(); return new Promise((r) => setTimeout(r, 0)).then(() => { document.querySelector("${OVER["the airport picker"].button}").click(); }); })()`);
    await settled(page);
    const swapped = { picker: await OVER["the airport picker"].isOpen(page), menu: await OVER.menu.isOpen(page), depth: await depthOf(page) };
    expect.soft(swapped.picker && !swapped.menu && swapped.depth === 1, `a menu closed and another opened at once leave the second open, at one entry: ${JSON.stringify(swapped)}`).toBe(true);
    await back(page);
    const pickerClosed = { url: page.url(), picker: await OVER["the airport picker"].isOpen(page) };
    expect.soft(onSite(page) && !pickerClosed.picker, `... and Back closes it: ${JSON.stringify(pickerClosed)}`).toBe(true);
    await leaves(page, "after them");
  });

  for (const [how, act] of BOTH) {
    test(`sheet: ${how} tucks the raised Sheet, and lets go of a picked flight first`, async ({ page }) => {
      await open(page, "/?fixture=1");
      await tap(page, HANDLE);
      await settled(page);
      const was = (await heightOf(page)) === "half";
      const raisedEntry = { was, depth: await depthOf(page) };
      expect.soft(was && raisedEntry.depth === 1, `the raised Sheet is one entry: ${JSON.stringify(raisedEntry)}`).toBe(true);
      await act(page);
      expect(was && onSite(page) && (await heightOf(page)) === "tucked" && (await depthOf(page)) === 0, `${how} tucks the raised Sheet`).toBe(true);
      const picked = await pickFromList(page);
      const rowPicked = { height: await heightOf(page), depth: await depthOf(page) };
      expect.soft(rowPicked.height === "half" && rowPicked.depth === 2, `a row picked has its card, an entry over the Sheet's height: ${JSON.stringify(rowPicked)}`).toBe(true);
      await act(page);
      expect.soft(onSite(page) && picked !== null && (await gone(page)), `${how} lets go of a flight picked in the Diorama: ${picked} then ${await cardName(page)}`).toBe(true);
      await act(page);
      const sheetTucked = { url: page.url(), height: await heightOf(page), depth: await depthOf(page) };
      expect.soft(onSite(page) && sheetTucked.height === "tucked" && sheetTucked.depth === 0, `... and then tucks the Sheet: ${JSON.stringify(sheetTucked)}`).toBe(true);
      await leaves(page, "then");
    });

    test(`sheet: ${how} at Full under a card closes the card first, then the height`, async ({ page }) => {
      await open(page, "/?fixture=1");
      await pickFromList(page);
      await tap(page, HANDLE);
      await settled(page);
      const was = (await heightOf(page)) === "full";
      const cardAtFull = { was, depth: await depthOf(page) };
      expect.soft(was && cardAtFull.depth === 2, `a card at Full is two entries still: ${JSON.stringify(cardAtFull)}`).toBe(true);
      await act(page);
      expect.soft(was && onSite(page) && (await gone(page)) && (await heightOf(page)) === "full", `${how} closes the card first, and keeps the height`).toBe(true);
      await act(page);
      const heightLast = { url: page.url(), height: await heightOf(page) };
      expect.soft(onSite(page) && heightLast.height === "tucked", `... then the height: ${JSON.stringify(heightLast)}`).toBe(true);
      await leaves(page, "then");
    });

    test(`sheet: ${how} closes a flight's card on the map, then tucks the Sheet, the map still`, async ({ page }) => {
      await open(page, MAP);
      await selectOnMap(page, HEX);
      await settled(page);
      const view = await settledView(page);
      const was = await shows(page, CARD);
      const mapPicked = { was, height: await heightOf(page), depth: await depthOf(page) };
      expect.soft(was && mapPicked.height === "half" && mapPicked.depth === 2, `a flight picked on the map raises the Sheet under its card, an entry each: ${JSON.stringify(mapPicked)}`).toBe(true);
      await act(page);
      const closed = { url: page.url(), card: await shows(page, CARD), view: await viewOf(page) };
      expect.soft(was && onSite(page) && !closed.card && closed.view === view, `${how} closes a flight's card on the map, and the map stays: ${JSON.stringify({ ...closed, was: view })}`).toBe(true);
      await act(page);
      const tucked = { url: page.url(), height: await heightOf(page), view: await viewOf(page) };
      expect.soft(onSite(page) && tucked.height === "tucked" && tucked.view === view, `... and then tucks the Sheet, and the map stays: ${JSON.stringify({ ...tucked, was: view })}`).toBe(true);
      await leaves(page, "with the card closed");
    });
  }

  test("sheet: the height, a card and a menu are an entry each, the last opened first", async ({ page }) => {
    await open(page, "/?fixture=1");
    const picked = await pickFromList(page);
    await OVER.menu.open(page);
    await settled(page);
    expect.soft(await depthOf(page), "the height, a card and a menu are an entry each").toBe(3);
    await back(page);
    const menuBacked = { url: page.url(), menu: await OVER.menu.isOpen(page), card: await cardName(page), picked };
    expect.soft(onSite(page) && !menuBacked.menu && menuBacked.card === picked, `Back closes the menu and keeps the card: ${JSON.stringify(menuBacked)}`).toBe(true);
    await back(page);
    const cardBacked = { url: page.url(), gone: await gone(page) };
    expect.soft(onSite(page) && cardBacked.gone, `... then the card: ${JSON.stringify(cardBacked)}`).toBe(true);
    await back(page);
    const heightBacked = { url: page.url(), height: await heightOf(page) };
    expect.soft(onSite(page) && heightBacked.height === "tucked", `... then the height: ${JSON.stringify(heightBacked)}`).toBe(true);
    await leaves(page, "then");
  });

  for (const dropped of [false, true]) {
    const name = dropped ? "Forward to an entry a refresh took the depth from" : "Forward";
    test(`forward: ${name} opens nothing again, and moves neither the map nor the address`, async ({ page }) => {
      await open(page, MAP);
      await OVER.menu.open(page);
      await settled(page);
      if (dropped) {
        await refresh(page);
        expect.soft(await evaluate(page, "history.state?.atcLayers === undefined"), "the refresh did take the depth from the entry").toBe(true);
      }
      await back(page);
      if (onSite(page)) await pan(page);
      const before = { view: onSite(page) ? await settledView(page) : null, address: await addressOf(page) };
      await forward(page);
      expect.soft(before.view !== null && onSite(page) && !(await OVER.menu.isOpen(page)), `${name} opens nothing again`).toBe(true);
      const after = { view: await viewOf(page), address: await addressOf(page) };
      expect.soft(before.view !== null && after.view === before.view && after.address === before.address, `... and moves neither the map nor the address: ${JSON.stringify({ before, after })}`).toBe(true);
      await leaves(page, `after ${name}`);
    });
  }

  test("follow: on the map, neither Back nor Escape ends a Journey or jumps the map", async ({ page }) => {
    await stubEnRouteFlight(page);
    await open(page, "/?fixture=1#map=7/33.6/-84.4");
    await selectOnMap(page, JBU_HEX, { forgetRoute: JBU });
    await page.getByRole("button", { name: "Follow this flight" }).locator("visible=true").first().click();
    await page.locator("[data-journey]").first().waitFor({ timeout: 30_000 });
    // Riding on the map, and the map's fly-in to the flight over: its view moving no faster than the follow's own drift.
    await waitForTruthy(page, `(() => { const j = ${JOURNEY}; return !!j && j.hex === "${JBU_HEX}" && j.stage === "map"; })()`, 60_000);
    await steady(async () => { const v = await viewOf(page); return v ? (JSON.parse(v) as number[]).slice(2).map((x) => Math.round(x * 10)) : null; }, "the map's zoom, bearing and pitch after the fly-in", { timeout: 30_000, every: 400 });
    await settled(page);
    expect.soft(await depthOf(page), "a followed flight's card is no entry: only the Sheet's height is").toBe(1);
    const riding = async () => (await evaluate(page, `(() => { const j = ${JOURNEY}; return j && j.hex === "${JBU_HEX}" ? j.stage : null; })()`)) === "map";
    await page.evaluate(`(() => { const m = ${GLOBE}.map; window.__moves = []; m.on("move", () => window.__moves.push([m.getZoom(), m.getPitch() / 10, m.getCenter().lng, m.getCenter().lat])); })()`);
    for (const [how, act] of BOTH) {
      await OVER.menu.open(page);
      await settled(page);
      const was = await OVER.menu.isOpen(page);
      await evaluate(page, "(window.__moves.length = 0, 0)");
      await act(page);
      const moves = ((await evaluate(page, "window.__moves")) as number[][] | null) ?? [];
      const jump = Math.max(0, ...moves.slice(1).flatMap((s, i) => s.map((v, k) => Math.abs(v - moves[i][k]))));
      expect(was && onSite(page) && !(await OVER.menu.isOpen(page)) && (await riding()), `${how} closes a menu over a Journey and keeps it on its flight`).toBe(true);
      expect.soft(moves.length > 3 && jump < 0.02, `... with no jump of the map: ${moves.length} moves, the largest ${jump.toFixed(4)}`).toBe(true);
    }
    await escape(page);
    const escapedJourney = { height: await heightOf(page), riding: await riding() };
    expect.soft(escapedJourney.height === "tucked" && escapedJourney.riding, `Escape tucks the Sheet over a Journey and keeps it: ${JSON.stringify(escapedJourney)}`).toBe(true);
    await escape(page);
    expect.soft(await riding(), "Escape with nothing open keeps the Journey").toBe(true);
    await page.evaluate(`(() => { const g = ${GLOBE}; const other = g.drawn.find((f) => f.properties.id !== "${JBU_HEX}"); g.select(other.properties.id); })()`);
    await settled(page);
    const pickedJourney = { depth: await depthOf(page), riding: await riding() };
    expect.soft(pickedJourney.depth === 0 && pickedJourney.riding, `another flight picked during a Journey shows no card, and is no entry: ${JSON.stringify(pickedJourney)}`).toBe(true);
    await leaves(page, "with a Journey and nothing open");
  });

  test("follow: in the Diorama, neither Back nor Escape ends the follow", async ({ page }) => {
    await open(page, "/?fixture=1");
    await pickFromList(page);
    const on = () => page.locator(`${CARD} [data-follow]`).getAttribute("data-follow", { timeout: 2_000 }).then((v) => v === "on", () => false);
    await page.locator(CARD).getByRole("button", { name: "Follow this flight" }).click();
    // The page learns of it from the Diorama's next frames, which software GL draws slowly.
    await waitForTruthy(page, "history.state?.atcLayers === 1", 5_000).catch(() => {});
    const followed = { on: await on(), layers: await evaluate(page, "history.state?.atcLayers") };
    expect.soft(followed.on && followed.layers === 1, `following the picked flight takes its card's entry away: ${JSON.stringify(followed)}`).toBe(true);
    for (const [how, act] of BOTH) {
      await OVER.menu.open(page);
      await settled(page);
      const was = await OVER.menu.isOpen(page);
      await act(page);
      expect(was && onSite(page) && !(await OVER.menu.isOpen(page)) && (await on()), `${how} closes a menu and keeps the Diorama's follow`).toBe(true);
    }
    await escape(page);
    const followEscaped = { height: await heightOf(page), on: await on() };
    expect.soft(followEscaped.height === "tucked" && followEscaped.on, `Escape tucks the Sheet and keeps the follow: ${JSON.stringify(followEscaped)}`).toBe(true);
    await escape(page);
    expect.soft(await on(), "Escape with nothing open keeps the follow").toBe(true);
  });

  test("escape: a Diorama camera goes back to Orbit once no layer is left, and the site is never left", async ({ page }) => {
    await open(page, "/?fixture=1");
    const named = () => page.locator(`${CAMERAS} button[aria-pressed='true']`).textContent();
    const drone = async () => {
      await raise(page);
      await page.locator(CAMERAS).getByRole("button", { name: "Drone", exact: true }).click();
      await expect.poll(named, { message: "Drone is pressed", timeout: 15_000 }).toContain("Drone");
    };
    await drone();
    await OVER.menu.open(page);
    await settled(page);
    await escape(page);
    expect.soft(!(await OVER.menu.isOpen(page)) && (await named())!.includes("Drone"), `Escape closes a menu first and keeps Drone: ${await named()}`).toBe(true);
    await escape(page);
    expect.soft((await heightOf(page)) === "tucked" && (await named())!.includes("Drone"), `... then tucks the Sheet, and keeps Drone: ${await named()}`).toBe(true);
    await escape(page);
    await expect.soft.poll(named, { message: "Escape with nothing open returns Drone to Orbit", timeout: 10_000 }).toContain("Orbit");
    // Picked, then Drone: the card first, as Back closes it, then the camera.
    await pickFromList(page);
    await drone();
    expect.soft(await named(), "Drone is on over a picked flight").toContain("Drone");
    await escape(page);
    expect.soft(await gone(page), "Escape lets go of the picked flight first").toBe(true);
    await escape(page);
    await escape(page);
    await expect.soft.poll(named, { message: "... and then returns to Orbit", timeout: 10_000 }).toContain("Orbit");
    const entries = await page.evaluate("history.length");
    for (let i = 0; i < 4; i++) await page.keyboard.press("Escape");
    await settled(page);
    const stayedOnSite = { url: page.url(), length: await page.evaluate("history.length"), entries, same: await page.evaluate("window.__same === true") };
    expect.soft(onSite(page) && stayedOnSite.length === entries && stayedOnSite.same, `Escape never leaves the site, nor adds an entry: ${JSON.stringify(stayedOnSite)}`).toBe(true);
    // A row of Escapes over open layers closes them and stops there.
    await pickFromList(page);
    await OVER.menu.open(page);
    await settled(page);
    for (let i = 0; i < 5; i++) await page.keyboard.press("Escape");
    await settled(page);
    const allClosed = { url: page.url(), menu: await OVER.menu.isOpen(page), gone: await gone(page), height: await heightOf(page) };
    expect.soft(onSite(page) && !allClosed.menu && allClosed.gone && allClosed.height === "tucked", `a row of Escapes closes every layer and stays on the site: ${JSON.stringify(allClosed)}`).toBe(true);
    await leaves(page, "after them");
  });

  test("link: a shared link adds no entry, keeps the router's state, and Escape lets go of its flight", async ({ page }) => {
    await open(page, "/?fixture=1");
    const flight = await pickFromList(page);
    for (const [name, path, shown] of [
      ["the Diorama's flight", `/?fixture=1&flight=${flight}`, flight],
      ["the map's flight", `/?fixture=1&flight=${CALLSIGN}#map=7/32.3/-97.1`, CALLSIGN],
      ["a map view", MAP, null],
      ["an airport and a map style", "/?fixture=1&airport=dfw&theme=dark", null],
      ["a camera", "/?fixture=1&camera=orbit", null],
    ] as [string, string, string | null][]) {
      await open(page, path);
      if (shown) await waitForTruthy(page, `document.querySelector("${CARD} h2")?.textContent.trim() === "${shown}" && !location.search.includes("flight=")`, 30_000).catch(() => {});
      await settled(page);
      const length = await page.evaluate("history.length");
      // Each open() here goes about:blank, then the link: the entries before the link are this test's own.
      expect.soft(shown === null || (await cardName(page)) === shown, `a link to ${name} shows its flight: ${await cardName(page)}`).toBe(true);
      expect.soft(await page.evaluate("history.state?.__NA === true"), `a link to ${name} keeps the router's own state in its entry`).toBe(true);
      await back(page);
      expect.soft(page.url(), `a link to ${name} adds no entry (${length} entries): Back leaves the site`).toBe("about:blank");
    }
    // The link's card is the page's own: Escape still lets go of it, and goes nowhere.
    await open(page, `/?fixture=1&flight=${CALLSIGN}#map=7/32.3/-97.1`);
    await page.locator(CARD).locator("visible=true").first().waitFor({ timeout: 30_000 });
    await escape(page);
    const flightLetGo = { url: page.url(), card: await shows(page, CARD) };
    expect.soft(onSite(page) && !flightLetGo.card, `Escape lets go of a link's flight, and stays on the site: ${JSON.stringify(flightLetGo)}`).toBe(true);
    await leaves(page, "then");
    // A link's camera, taken up before the router listens: the entry is still the router's, so Back does not load the page again.
    await open(page, "/?fixture=1&camera=orbit");
    await OVER.menu.open(page);
    await settled(page);
    await back(page);
    const notReloaded = { url: page.url(), menu: await OVER.menu.isOpen(page), same: await evaluate(page, "window.__same === true") };
    expect.soft(onSite(page) && !notReloaded.menu && notReloaded.same === true, `Back over a link's own entry does not load the page again: ${JSON.stringify(notReloaded)}`).toBe(true);
  });

  test("entries: a reload with a layer open, an airport switched under one, an address edited by hand", async ({ page }) => {
    await open(page, MAP);
    await OVER.menu.open(page);
    await settled(page);
    await pan(page);
    const address = await addressOf(page);
    await page.reload();
    await page.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
    await settled(page, 30_000);
    expect.soft(await addressOf(page), "a reload with a layer open opens on the same address").toBe(address);
    await leaves(page, "after a reload with a layer open");

    await open(page, "/?fixture=1");
    await pickFromList(page);
    await OVER["the airport picker"].open(page);
    await page.getByRole("combobox").locator("visible=true").last().fill("dfw");
    await page.keyboard.press("Enter");
    await expect
      .soft.poll(async () => { const address = await addressOf(page); return address.includes("airport=dfw") && (await evaluate(page, "history.state?.atcLayers")) === 0 && !(await shows(page, CARD)) ? true : address; }, { message: "another airport closes the card and the picker, with no entry left and its own address", timeout: 30_000 })
      .toBe(true);
    await settled(page);
    await leaves(page, "at another airport");

    await open(page, MAP);
    await page.evaluate("(location.hash = '#map=7/33.6/-84.4', 0)");
    await settled(page);
    await settledView(page);
    const at = await centreOf(page);
    expect.soft(Math.hypot(at[0] + 84.4, at[1] - 33.6) < 0.01, `an address edited by hand still takes the map there: ${at}`).toBe(true);
    await back(page);
    await settledView(page);
    const from = await centreOf(page);
    expect.soft(Math.hypot(from[0] + 97.1, from[1] - 32.3) < 0.01, `... and Back takes it back, as today: ${from}`).toBe(true);
  });
});
