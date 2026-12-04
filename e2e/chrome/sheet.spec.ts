import type { BrowserContextOptions, Page } from "@playwright/test";
import { selectOnMap } from "../support/fiber";
import { CALLSIGN, HEX, stubEnRouteFlight } from "../support/stubs";
import { expect, test } from "../support/test";
import { CAMERAS, CARD, closeMenu, FOLLOW, GLOBE, HANDLE, heightIs, heightOf, layersAre, MENU, openMenu, PHONE, press, ROWS, SCENE, SEARCH, searchFor, settled, sheetTo, steady, waitForTraffic, waitForTruthy } from "./chrome";

/** How long a dismissed stale-feed strip is watched for coming back while the feed is still stale, ms. */
const STALE_HOLD_MS = 1_500;

/**
 * The Sheet (CONTEXT.md), on the frozen fixture: its three heights on a phone, by its handle, the keyboard, a drag and
 * a flick; that a drag is its transform alone; what a tap on the map, a pick and a 3D camera do to it; the home of
 * every control; search in it; the panel it is docked as everywhere else; the focus without a pointer; the map's
 * airports; the notice strip; and what a layer over it leaves. Ported from scripts/smoke-sheet.mjs, a test per part.
 */

const SHEET = "[data-sheet]";
/** Empty map on the phone, under the top bar and clear of the airfield. */
const EMPTY = { x: 60, y: 150 };
const DESKTOP: BrowserContextOptions = { viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false };

/** Opens `path` (query and hash, after "/?") and waits as the smoke's open() did: the map's traffic, or the Diorama and the Sheet laid out. */
async function open(page: Page, baseURL: string, path = "fixture=1") {
  await page.goto(`${baseURL}/?${path}`);
  if (path.includes("#map=")) {
    await page.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
    await waitForTraffic(page);
  } else {
    await waitForTruthy(page, `!!${SCENE} && !!document.querySelector("#movements-rows li")`, 60_000);
    await waitForTruthy(page, `!!document.querySelector("[data-sheet]").style.height || document.querySelector("[data-sheet]").dataset.sheet === "docked"`, 20_000);
  }
  await settled(page, 30_000);
}

const tallOf = (page: Page) => page.locator(SHEET).evaluate((el) => Math.round(el.getBoundingClientRect().height));
const bottomOf = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => el.getBoundingClientRect().bottom);
const top = (page: Page) => page.locator(SHEET).evaluate((el) => el.getBoundingClientRect().top);
const handleName = (page: Page) => page.locator(HANDLE).getAttribute("aria-label");
const cardShows = (page: Page) => page.locator(CARD).count().then((n) => n > 0);
const cardGoes = (page: Page) => page.locator(CARD).waitFor({ state: "detached", timeout: 30_000 }).then(() => true, () => false);
const cardComes = (page: Page) => page.locator(CARD).waitFor({ timeout: 30_000 }).then(() => true, () => false);
const pickRow = async (page: Page, n = 0) => {
  await page.locator(ROWS).nth(n).evaluate((el: HTMLElement) => el.click());
  return cardComes(page);
};

/** A finger drawn from one point to another over `ms`, in steps, then lifted. */
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, ms: number, { steps = 12, during = async () => {} } = {}) {
  const cdp = await page.context().newCDPSession(page);
  const point = (x: number, y: number) => [{ x, y, id: 1 }];
  // A flick's events carry its own times: a page drawn by software GL can be slow to take them. A list scrolls by the page's.
  const began = Date.now() / 1000;
  const flick = ms < 250;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(from.x, from.y), ...(flick && { timestamp: began }) });
  for (let i = 1; i <= steps; i++) {
    // Measures time: the touch moves are spread over `ms`, the drag's speed (a flick is a fast one).
    await page.waitForTimeout(ms / steps);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps), ...(flick && { timestamp: began + (ms * i) / steps / 1000 }) });
  }
  await during();
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], ...(flick && { timestamp: began + ms / 1000 }) });
  await cdp.detach().catch(() => {});
}

test.describe("the Sheet on a phone", () => {
  test.use({ ...PHONE, reducedMotion: "reduce" });

  test("heights: Tucked first, the handle and the keyboard reach every height", async ({ page, baseURL, app }) => {
    void app;
    await open(page, baseURL!);
    expect.soft([await heightOf(page), await tallOf(page)], "the page opens Tucked, 100 px").toEqual(["tucked", 100]);
    expect.soft(await page.locator("section[aria-label='Airport'] h2").innerText(), "Tucked shows the airport").toBe("ATL Live");
    expect.soft(await page.locator("section[aria-label='Airport'] h2 + p").innerText(), "... its counts and wind").toMatch(/^\d+ tracked, wind /);
    await expect.soft(page.getByRole("button", { name: "Movements", exact: true }), "... and the way to its movements").toBeVisible();
    expect.soft(await page.locator(".sheet-rest").first().evaluate((el) => getComputedStyle(el).visibility), "... and hides the rest of it, from the keyboard as well").toBe("hidden");
    const said: [string | null | false, string | null, number][] = [];
    for (const height of ["half", "full", "tucked"]) {
      await page.locator(HANDLE).click();
      said.push([(await heightIs(page, height)) && (await heightOf(page)), await handleName(page), await tallOf(page)]);
    }
    expect.soft(said.map(([h, name]) => [h, name]), "the handle goes up a step, and from Full to Tucked, and says which it is at").toEqual([["half", "Sheet height: Half"], ["full", "Sheet height: Full"], ["tucked", "Sheet height: Tucked"]]);
    const bar = await bottomOf(page, "[data-top-chrome]");
    expect.soft(said[0][2] <= 473 && said[0][2] > 200 && 844 - said[1][2] === Math.max(100, Math.round(bar + 16)), `Half is 56% of the screen at the most, Full leaves a strip of map under the top bar: ${said[0][2]}, ${said[1][2]}, bar ${bar}`).toBe(true);
    await page.locator(HANDLE).focus();
    const keys: (string | null)[] = [];
    for (const key of ["ArrowUp", "ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "Enter"]) {
      await page.keyboard.press(key);
      await settled(page);
      keys.push(await heightOf(page));
    }
    expect.soft(keys, "the keyboard reaches every height").toEqual(["half", "full", "full", "half", "tucked", "half"]);
  });

  test("taps: a pick, a tap on the map, a followed flight, a link's flight", async ({ page, baseURL, app }) => {
    void app;
    await open(page, baseURL!);
    const tap = () => page.touchscreen.tap(EMPTY.x, EMPTY.y);
    await sheetTo(page, "full");
    const lowered = { row: await pickRow(page, 1), height: await heightIs(page, "half") };
    expect.soft(lowered.row && lowered.height, `a pick from Full lowers it to Half, with the card: ${JSON.stringify(lowered)}`).toBe(true);
    await tap();
    const mapTapped = { height: await heightIs(page, "tucked"), card: await cardShows(page) };
    expect.soft(mapTapped.height && mapTapped.card, `a tap on empty map tucks a raised Sheet and keeps the pick: ${JSON.stringify(mapTapped)}`).toBe(true);
    await tap();
    const pickLetGo = { card: await cardGoes(page), layers: await layersAre(page, 0) };
    expect.soft(pickLetGo.card && pickLetGo.layers, `... and on a Tucked one lets the pick go: ${JSON.stringify(pickLetGo)}`).toBe(true);
    const pickRaised = { row: await pickRow(page, 1), height: await heightIs(page, "half"), layers: await layersAre(page, 2) };
    expect.soft(pickRaised.row && pickRaised.height && pickRaised.layers, `a pick raises it from Tucked to Half: ${JSON.stringify(pickRaised)}`).toBe(true);
    const picked = (await page.locator(`${CARD} h2`).innerText()).trim();
    await page.locator(FOLLOW).click();
    await waitForTruthy(page, `document.querySelector(${JSON.stringify(FOLLOW)}).dataset.follow === "on"`, 5_000);
    for (let i = 0; i < 3; i++) {
      await tap();
      await settled(page);
    }
    expect.soft([await heightOf(page), await page.locator(FOLLOW).getAttribute("data-follow")], "taps on empty map never drop a followed flight").toEqual(["tucked", "on"]);
    expect.soft(await page.locator(FOLLOW).innerText(), "following at Tucked, its row has Stop").toBe("Stop");
    await expect.soft(page.locator("button[aria-label='Cameras']"), "... and the way to the cameras").toBeVisible();
    // A link's flight leaves it Tucked.
    await open(page, baseURL!, `fixture=1&flight=${picked}`);
    const linked = { card: await cardComes(page), height: await heightOf(page), layers: await layersAre(page, 0) };
    expect.soft(linked.card && linked.height === "tucked" && linked.layers, `a link's flight has its card, and leaves the Sheet Tucked: ${JSON.stringify(linked)}`).toBe(true);
  });

  test("the map: a pick, a tap, a Journey's 3D camera and another airport", async ({ page, baseURL, app }) => {
    void app;
    await stubEnRouteFlight(page);
    await open(page, baseURL!, "fixture=1#map=7/33.6/-84.4");
    await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
    const mapPicked = { card: await cardComes(page), height: await heightIs(page, "half") };
    expect.soft(mapPicked.card && mapPicked.height, `a flight picked on the map raises it to Half: ${JSON.stringify(mapPicked)}`).toBe(true);
    await page.touchscreen.tap(60, 160);
    const mapTappedAgain = { height: await heightIs(page, "tucked"), card: await cardShows(page) };
    expect.soft(mapTappedAgain.height && mapTappedAgain.card, `a tap on empty map tucks it and keeps the pick: ${JSON.stringify(mapTappedAgain)}`).toBe(true);
    await page.locator(FOLLOW).click();
    await page.locator("section[aria-label^='Followed flight']").waitFor({ timeout: 30_000 });
    await page.locator("button[aria-label='Cameras']").click();
    const cameras = { height: await heightIs(page, "half"), group: await page.getByRole("group", { name: "En-route camera" }).isVisible() };
    expect.soft(cameras.height && cameras.group, `a Journey's cameras are one press from Tucked: ${JSON.stringify(cameras)}`).toBe(true);
    await page.keyboard.press("2");
    expect.soft(await heightIs(page, "tucked"), "a 3D camera tucks it").toBe(true);
    await page.touchscreen.tap(60, 200);
    await settled(page);
    expect.soft(await page.locator("section[aria-label^='Followed flight']").count(), "a tap on the map keeps the Journey").toBe(1);
    await page.locator("section[aria-label^='Followed flight'] [data-follow]").click();
    await expect.soft(page.locator("section[aria-label^='Followed flight']"), "Stop ends it, from Tucked").toHaveCount(0, { timeout: 10_000 });
    await sheetTo(page, "half");
    await press(page, "button[aria-label$='change airport']");
    await page.getByRole("combobox", { name: /Search airports/ }).fill("dfw");
    await page.keyboard.press("Enter");
    expect.soft(await heightIs(page, "tucked"), "a picked airport tucks it").toBe(true);
  });

  test("search: Full while open, the height back once closed, / opens it, a flight found at Half", async ({ page, baseURL, app }) => {
    void app;
    await open(page, baseURL!);
    await sheetTo(page, "half");
    await page.locator(SEARCH).click();
    const searchAtFull = { height: await heightIs(page, "full"), field: await page.locator("#atc-search").evaluate((el) => ({ focused: el === document.activeElement, fontSize: parseFloat(getComputedStyle(el).fontSize), top: el.getBoundingClientRect().top })) };
    expect.soft(searchAtFull.height && searchAtFull.field.focused && searchAtFull.field.fontSize >= 16 && searchAtFull.field.top < 260, `search takes a phone's Sheet to Full, its field on top and focused: ${JSON.stringify(searchAtFull)}`).toBe(true);
    await page.keyboard.press("Escape");
    const searchClosed = { height: await heightIs(page, "half"), fields: await page.locator("#atc-search").count() };
    expect.soft(searchClosed.height && searchClosed.fields === 0, `closing it gives back the height it had: ${JSON.stringify(searchClosed)}`).toBe(true);
    await page.keyboard.press("/");
    await page.locator("#atc-search").waitFor({ timeout: 5_000 });
    const slashOpened = await page.locator("#atc-search").evaluate((el: HTMLInputElement) => ({ focused: el === document.activeElement, value: el.value }));
    expect.soft(slashOpened.focused && slashOpened.value === "", `/ opens it, empty and focused: ${JSON.stringify(slashOpened)}`).toBe(true);
    await searchFor(page, "DAL524");
    await page.locator("#atc-search-list [role='option']").first().waitFor({ timeout: 5_000 });
    await page.keyboard.press("Enter");
    const flightFound = { card: await cardComes(page), height: await heightIs(page, "half"), layers: await layersAre(page, 2) };
    expect.soft(flightFound.card && flightFound.height && flightFound.layers, `a flight found shows its card at Half: ${JSON.stringify(flightFound)}`).toBe(true);
  });

  test("access: names, the keyboard's path, and where the focus goes", async ({ page, baseURL, app }) => {
    void app;
    await open(page, baseURL!);
    const at = () => page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      return el === document.body ? "body" : (el.getAttribute("aria-label") ?? el.id ?? "") || el.textContent!.trim();
    });
    const focusIs = (what: string) => waitForTruthy(page, `(() => { const el = document.activeElement; return (el.getAttribute("aria-label") || el.id || el.textContent.trim()) === ${JSON.stringify(what)}; })()`, 5_000).then(() => true, () => false);
    const holds = (selector: string) => waitForTruthy(page, `document.activeElement.matches(${JSON.stringify(selector)})`, 5_000).then(() => true, () => false);
    expect.soft([await page.locator(SHEET).getAttribute("aria-label"), await handleName(page), await page.locator(HANDLE).evaluate((el) => el.tagName)], "the Sheet and its handle are named").toEqual(["Sheet", "Sheet height: Tucked", "BUTTON"]);
    await page.keyboard.press("Tab");
    const seen: string[] = [];
    for (let i = 0; i < 12; i++) {
      seen.push(await at());
      await page.keyboard.press("Tab");
    }
    expect.soft(seen.includes("Menu") && seen.includes("Sheet height: Tucked") && seen.includes("Movements") && !seen.some((s) => /^(column-tab|Orbit|Share this view)/.test(s)), `Tucked, the keyboard finds the bar, the handle and the row's button, and nothing that is hidden: ${seen.join(", ")}`).toBe(true);
    await page.locator(MENU).focus();
    await page.keyboard.press("Enter");
    const menuFocus = { focus: await focusIs("Menu"), tag: await page.evaluate(() => document.activeElement!.tagName) };
    expect.soft(menuFocus.focus && menuFocus.tag === "H2", `the menu opened by keyboard has the focus on its title: ${JSON.stringify(menuFocus)}`).toBe(true);
    await page.keyboard.press("Escape");
    expect.soft(await holds("[data-open-menu]"), "... and gives it back to its button").toBe(true);
    await sheetTo(page, "half");
    await page.locator(ROWS).nth(1).focus();
    await page.keyboard.press("Enter");
    const name = (await page.locator(`${CARD} h2`).innerText({ timeout: 10_000 })).trim();
    expect.soft(await focusIs(name), `a row picked by keyboard gives the focus to the card's title: ${await at()}`).toBe(true);
    await page.keyboard.press("Escape");
    await cardGoes(page);
    expect.soft(await holds("#movements-rows button[data-row]"), `... and gets it back as the card closes: ${await at()}`).toBe(true);
    await page.locator("#column-tab-movements").focus();
    await page.keyboard.press("Escape");
    expect.soft((await heightIs(page, "tucked")) && (await focusIs("Sheet height: Tucked")), `tucked under the focus, it goes to the handle: ${await at()}`).toBe(true);
    await page.getByRole("button", { name: "Movements", exact: true }).focus();
    await page.keyboard.press("Enter");
    expect.soft((await heightIs(page, "half")) && (await focusIs("ATL Live")), `a button that goes as it raises the Sheet leaves the focus on the title: ${await at()}`).toBe(true);
    await page.locator(MENU).focus();
    await page.keyboard.press("Enter");
    await focusIs("Menu");
    await page.locator(HANDLE).focus();
    await page.keyboard.press("ArrowDown");
    await page.locator("section[aria-label='Menu']").waitFor({ state: "detached", timeout: 10_000 });
    await settled(page);
    expect.soft(await holds("[data-sheet-handle]"), `the menu closed by the handle leaves the focus there: ${await at()}`).toBe(true);
    await page.locator(SEARCH).focus();
    await page.keyboard.press("Enter");
    await searchFor(page, "DAL524");
    await page.locator("#atc-search-list [role='option']").first().waitFor({ timeout: 5_000 });
    await page.keyboard.press("Enter");
    expect.soft(await focusIs("DAL524"), `a flight found by search gives the focus to its card's title: ${await at()}`).toBe(true);
    await page.locator("[role='application']").focus();
    await page.keyboard.press("Escape");
    await cardGoes(page);
    expect.soft(await page.evaluate(() => document.activeElement!.getAttribute("role")), "the model keeps the focus a tap on it took, as the card closes").toBe("application");
  });

  test("kept: the handle's whole 44 px, what the menu leaves, and what a followed flight keeps under its card", async ({ page, baseURL, app }) => {
    void app;
    await open(page, baseURL!);
    const gaps = await page.locator(HANDLE).evaluate((el) => {
      const r = el.getBoundingClientRect();
      const miss: number[] = [];
      for (let y = r.top + 1; y < r.bottom; y += 2) if (!el.contains(document.elementFromPoint((r.left + r.right) / 2, y))) miss.push(Math.round(y - r.top));
      return { height: r.height, miss };
    });
    expect.soft(gaps.height >= 44 && gaps.miss.length === 0, `all of the handle's 44 px takes a press: ${JSON.stringify(gaps)}`).toBe(true);
    await sheetTo(page, "full");
    const more = page.locator("button[aria-controls='movements-rows']");
    await more.evaluate((el: HTMLElement) => el.click());
    await openMenu(page);
    await page.touchscreen.tap(EMPTY.x, 90);
    await expect.soft(page.locator("section[aria-label='Menu']"), "a tap on the map with the menu over a raised Sheet closes it").toHaveCount(0, { timeout: 5_000 });
    expect.soft(await heightIs(page, "tucked"), `... and tucks the Sheet: ${await heightOf(page)}`).toBe(true);
    expect.soft(await more.getAttribute("aria-expanded"), "the movements stay unfolded").toBe("true");
    await sheetTo(page, "half");
    await press(page, "#column-tab-board");
    await openMenu(page);
    await closeMenu(page);
    expect.soft(await page.locator("#column-tab-board").getAttribute("aria-selected"), "the menu opened and closed leaves the tab it was on").toBe("true");
    await press(page, "#column-tab-movements");
    await pickRow(page, 1);
    await press(page, FOLLOW);
    await waitForTruthy(page, `document.querySelector(${JSON.stringify(FOLLOW)}).dataset.follow === "on"`, 5_000);
    await sheetTo(page, "full");
    const left: string[] = [];
    for (const selector of ["#column-tab-movements", "#column-tab-pulse", "#column-tab-board", ".counts", "[data-weather]"]) if (!(await page.locator(`${CARD} ${selector}`).isVisible())) left.push(selector);
    expect.soft(left, "following, the movements, Pulse, Board, counts and wind are under the card").toEqual([]);
  });

  test("kept on the map: a tap lets go of another flight picked during a Journey, and keeps the Journey", async ({ page, baseURL, app }) => {
    void app;
    await stubEnRouteFlight(page);
    await open(page, baseURL!, "fixture=1#map=7/33.6/-84.4");
    await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
    await press(page, `${CARD} [data-follow]`);
    await page.locator("section[aria-label^='Followed flight']").waitFor({ timeout: 30_000 });
    const id = await page.evaluate(`${GLOBE}.screenPoints().find((d) => d.id !== ${JSON.stringify(HEX)})?.id`);
    // Tucked first, then the pick and the tap back to back: the tap comes before the map's next draw tells the page of the pick, and still lets it go.
    await sheetTo(page, "tucked");
    await page.evaluate(`(${GLOBE}.select(${JSON.stringify(id)}), 0)`);
    await page.touchscreen.tap(60, 160);
    const letGo = await waitForTruthy(page, `${GLOBE}.selectedId === null`, 10_000).then(() => true, () => false);
    const journeys = await page.locator("section[aria-label^='Followed flight']").count();
    expect.soft(letGo && journeys === 1, `a tap on empty map lets go of another flight picked during a Journey, and keeps the Journey: ${JSON.stringify({ id, letGo, selected: await page.evaluate(`${GLOBE}.selectedId`), journeys })}`).toBe(true);
  });

  test("airports: the World map's list of airports in view, raised by Airports", async ({ page, baseURL, app }) => {
    void app;
    await airportsChecks(page, baseURL!, "390x844", true);
  });

  test("notices: with nothing to say there is no strip, and its status region waits", async ({ page, baseURL, app }) => {
    void app;
    await open(page, baseURL!);
    expect.soft(await page.locator("[data-notice]").count(), "no strip").toBe(0);
    expect.soft(await page.locator("[data-top-chrome] [role='status']").count(), "its status region waits").toBe(1);
  });

  for (const feed of ["stale", "offline"]) {
    test(`notices: a feed that is ${feed}`, async ({ page, baseURL, app }) => {
      void app;
      await noticeChecks(page, baseURL!, "390x844", feed, true);
    });
  }
});

test.describe("the Sheet on a phone, its drags", () => {
  // Under reduced motion on sw, as the smoke ran it; on the gpu lane with motion on, as a reader with no setting has it.
  test.use({ ...PHONE, reducedMotion: async ({}, provide, testInfo) => provide(testInfo.project.name === "gpu" ? "no-preference" : "reduce") });

  test("drags and flicks @gpu", async ({ page, baseURL, app }) => {
    void app;
    await open(page, baseURL!);
    const grab = async () => ({ x: 120, y: Math.round(await top(page)) + 60 });
    let from = await grab();
    await drag(page, from, { x: 120, y: from.y - 290 }, 500);
    expect.soft(await heightIs(page, "half"), `a drag up of the title row rests at the nearest height: ${await heightOf(page)}`).toBe(true);
    from = await grab();
    await drag(page, from, { x: 120, y: from.y - 60 }, 500);
    expect.soft(await heightIs(page, "half"), `... and goes back where it was when that is nearest: ${await heightOf(page)}`).toBe(true);
    from = await grab();
    await drag(page, from, { x: 120, y: from.y - 60 }, 80, { steps: 4 });
    expect.soft(await heightIs(page, "full"), `a flick goes one step up: ${await heightOf(page)}`).toBe(true);
    expect.soft(await layersAre(page, 1), "... and Back knows of it: one entry for the height").toBe(true);
    // At Full the list scrolls first.
    await page.locator("#movements-rows ~ * button, button:has-text('more moving')").first().evaluate((el: HTMLElement) => el.click());
    await settled(page);
    const scrolled = () => page.locator("[data-sheet-body]").evaluate((el) => el.scrollTop);
    await drag(page, { x: 120, y: 650 }, { x: 120, y: 350 }, 400);
    const down = await steady(scrolled, "the list's scroll after a drag up");
    expect.soft(down > 100 && (await heightOf(page)) === "full", `at Full a drag up of the list scrolls it: ${down}`).toBe(true);
    await drag(page, { x: 120, y: 400 }, { x: 120, y: 440 }, 300);
    await steady(scrolled, "the list's scroll after a drag down");
    expect.soft((await scrolled()) < down && (await heightOf(page)) === "full", `... a drag down scrolls it back first: ${await scrolled()}`).toBe(true);
    await page.locator("[data-sheet-body]").evaluate((el) => el.scrollTo(0, 0));
    await drag(page, { x: 120, y: 300 }, { x: 120, y: 360 }, 80, { steps: 4 });
    expect.soft(await heightIs(page, "half"), `... and a pull down from its top lowers the Sheet: ${await heightOf(page)}`).toBe(true);
    // A press on a control that becomes a drag is no press of it.
    const button = (await page.locator("#column-tab-board").boundingBox())!;
    await drag(page, { x: button.x + 20, y: button.y + 20 }, { x: button.x + 20, y: button.y + 90 }, 80, { steps: 4 });
    await heightIs(page, "tucked");
    expect.soft([await heightOf(page), await page.locator("#column-tab-board").getAttribute("aria-selected")], "a drag that begins on a control moves the Sheet and does not press it").toEqual(["tucked", "false"]);
    // Mid-drag: the transform alone, nothing laid out or framed again.
    await page.evaluate(`(() => {
      const scene = ${SCENE};
      window.__framed = 0;
      for (const name of ["resize", "setFreeArea"]) { const own = scene[name].bind(scene); scene[name] = (...a) => { window.__framed++; return own(...a); }; }
      window.__sized = 0;
      new ResizeObserver(() => window.__sized++).observe(document.querySelector("[data-sheet]"));
    })()`);
    // Whatever framing the last move still owed is done: the counts stop rising.
    await steady(() => page.evaluate("[window.__framed, window.__sized]"), "the scene's framing and the Sheet's box at rest", { every: 300 });
    await page.evaluate("(window.__framed = window.__sized = 0)");
    from = await grab();
    let mid: { transform: string; framed: number; sized: number; visible: string } | null = null;
    await drag(page, from, { x: 120, y: from.y - 250 }, 600, {
      during: async () => {
        mid = (await page.evaluate(`({ transform: document.querySelector("[data-sheet]").style.transform, framed: window.__framed, sized: window.__sized, visible: getComputedStyle(document.querySelector("[data-sheet-body]")).visibility })`)) as typeof mid;
      },
    });
    const m = mid as { transform: string; framed: number; sized: number; visible: string } | null;
    expect.soft(!!m && /translateY\(/.test(m.transform) && m.framed === 0 && m.sized <= 2 && m.visible === "visible", `a drag moves it by its transform, what is in it showing, its box laid out once and the model framed not at all: ${JSON.stringify(m)}`).toBe(true);
    await heightIs(page, "half");
    // Framed with the scene's next frame after the Sheet settles, which a loaded machine draws late.
    await expect.soft.poll(() => page.evaluate("window.__framed") as Promise<number>, { message: "... and the model is framed again once it has settled", timeout: 10_000 }).toBeGreaterThan(0);
  });
});

test.describe("the Sheet on a phone, motion on", () => {
  test.use({ ...PHONE, reducedMotion: "no-preference" });
  test("it eases to its height (and snaps under reduced motion, above) @gpu", async ({ page, baseURL, app }) => {
    void app;
    await open(page, baseURL!);
    await page.evaluate(`(() => { window.__eased = 0; const own = Element.prototype.animate; Element.prototype.animate = function (...a) { if (this.matches("[data-sheet]")) window.__eased++; return own.apply(this, a); }; })()`);
    await page.locator(HANDLE).click();
    const eased = { height: await heightIs(page, "half"), eased: await page.evaluate("window.__eased") };
    expect(eased.height && eased.eased === 1, `it eases to its height: ${JSON.stringify(eased)}`).toBe(true);
  });
});

for (const [name, options] of [
  ["390x844", PHONE],
  ["667x375", { viewport: { width: 667, height: 375 }, isMobile: true, hasTouch: true }],
  ["1280x800", DESKTOP],
] as [string, BrowserContextOptions][]) {
  test.describe(`the Sheet's homes at ${name}`, () => {
    test.use({ ...options, reducedMotion: "reduce" });
    test("every control of the app where it lives, on the airport and on the World map", async ({ page, baseURL, app }) => {
      void app;
      await open(page, baseURL!);
      const docked = (await heightOf(page)) === null;
      const missing: string[] = [];
      const has = async (what: string, locator: ReturnType<Page["locator"]>) => {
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
      const button = (what: string, where: Page | ReturnType<Page["locator"]> = page) => has(what, where.getByRole("button", { name: what, exact: true }));
      const bar = page.locator("[data-top-bar]");
      await has("airport", bar.getByRole("button", { name: /change airport/ }));
      await has("search", bar.locator(SEARCH));
      await has("menu", bar.locator(MENU));
      expect.soft(missing, "the top bar has the airport, search and one menu button").toEqual([]);
      expect.soft(await bar.getByRole("button").count(), "... and nothing else").toBe(3);
      missing.length = 0;
      await sheetTo(page, "full");
      for (const tab of ["movements", "pulse", "board"]) await has(tab, page.locator(`#column-tab-${tab}`));
      for (const camera of ["Orbit", "Tower", "Drone", "Approach"]) await button(camera, page.locator(CAMERAS));
      for (const what of ["counts", "wind"]) await has(what, page.locator(what === "counts" ? ".counts" : "[data-weather]"));
      const foot = page.locator("[data-time-bar]");
      for (const [what, at] of [["LIVE", foot.locator("[data-live]")], ["10x", foot.getByRole("button", { name: /10/ })], ["30x", foot.getByRole("button", { name: /30/ })], ["the moment", foot.locator("input[type='range']")], ["the clock", foot.locator("time")], ["share", foot.getByRole("button", { name: "Share this view" })]] as const) await has(what, at);
      expect.soft(missing, "movements, Pulse, Board, the cameras, the counts and wind, the replay and share are in the Sheet").toEqual([]);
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
      expect.soft(missing, `filters, alerts, map style, graphics, turns and the color key are in the menu, zoom ${docked ? "on the map" : "in the menu"}`).toEqual([]);
      // The dot, while filters or alerts are on.
      const dot = () => page.locator("[data-menu-dot]").count();
      const before = await dot();
      await press(page, "section[aria-label='Menu'] button[aria-label^='Filters']");
      await press(page, "[aria-label='Filters']:not(button) button[aria-pressed='false']");
      await page.locator("[data-menu-dot]").waitFor({ timeout: 5_000 }).catch(() => {});
      expect.soft([before, await dot(), await page.locator(MENU).getAttribute("aria-label")], "a dot on the menu says a filter is on, in its name as well").toEqual([0, 1, "Menu, filters on"]);
      await closeMenu(page);
      const menuDot = { dot: await dot(), docked, height: await heightOf(page) };
      expect.soft(menuDot.dot === 1 && (menuDot.docked || menuDot.height === "full"), `... with the menu closed too, and closing it gives the Sheet back its height: ${JSON.stringify(menuDot)}`).toBe(true);
      // On the World map.
      await open(page, baseURL!, "fixture=1#map=7/32.3/-97.1");
      missing.length = 0;
      await openMenu(page);
      await has("radar", page.locator("[data-radar] button"));
      await has("reset", page.getByRole("button", { name: "Reset view" }));
      expect.soft(missing, "on the World map the menu has the radar and the way back to the airport").toEqual([]);
      expect.soft([await page.locator("[data-legend]").count(), await page.locator(CAMERAS).count()], "... and no color key or Diorama cameras").toEqual([0, 0]);
    });
  });
}

test.describe("the Sheet docked", () => {
  for (const [width, height] of [[640, 900], [667, 375], [820, 1180], [956, 440], [1280, 800], [1920, 1080]]) {
    test.describe(`${width}x${height}`, () => {
      test.use({ viewport: { width, height }, reducedMotion: "reduce" });
      test(`${width}x${height}: docked at the right, a pick one entry, Hide and Show`, async ({ page, baseURL, app }) => {
        void app;
        await open(page, baseURL!);
        const box = (await page.locator(SHEET).boundingBox())!;
        expect.soft((await heightOf(page)) === null && Math.round(box.width) === 400 && Math.round(width - box.x - box.width) === 16 && Math.round(box.y) === 16 && box.y + box.height <= height - 15, `docked at the right, 400 px wide, 16 px from the edges, no taller than the screen: ${JSON.stringify(box)}`).toBe(true);
        const topBar = { ...(await page.locator("[data-top-bar]").evaluate((el) => { const r = el.getBoundingClientRect(); return { right: r.right, width: r.width }; })), left: box.x };
        expect.soft(topBar.right <= topBar.left && topBar.width >= 190, `the top bar stands beside it: ${JSON.stringify(topBar)}`).toBe(true);
        const pickedOne = { row: await pickRow(page), layers: await layersAre(page, 1) };
        expect.soft(pickedOne.row && pickedOne.layers, `a pick is one entry, its card's: ${JSON.stringify(pickedOne)}`).toBe(true);
        await page.locator("[data-sheet-hide]").click();
        const hidden = { show: await page.locator("[data-sheet-show]").isVisible(), sheet: await page.locator(SHEET).isVisible(), layers: await layersAre(page, 1) };
        expect.soft(hidden.show && !hidden.sheet && hidden.layers, `Hide leaves the Show button, and the pick: ${JSON.stringify(hidden)}`).toBe(true);
        await page.locator("[data-sheet-show]").click();
        const shownAgain = { card: await page.locator(CARD).isVisible(), shows: await page.locator("[data-sheet-show]").count() };
        expect.soft(shownAgain.card && shownAgain.shows === 0, `Show brings it back as it was: ${JSON.stringify(shownAgain)}`).toBe(true);
      });
    });
  }

  test.describe("1280x800", () => {
    test.use({ ...DESKTOP, reducedMotion: "reduce" });

    test("a hidden panel is not remembered, and a raised Sheet docked leaves Back nothing to lower", async ({ page, baseURL, app }) => {
      void app;
      await open(page, baseURL!);
      await page.locator("[data-sheet-hide]").click();
      await page.reload();
      await page.locator(`${SHEET}[data-sheet='docked']`).waitFor({ timeout: 60_000 });
      expect.soft(await page.locator(SHEET).isVisible(), "a hidden panel is not remembered").toBe(true);
      // Turned on its side with a height: no entry is left behind.
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator(`${SHEET}[data-height]`).waitFor();
      await sheetTo(page, "half");
      const raised = await layersAre(page, 1);
      await page.setViewportSize({ width: 844, height: 390 });
      const dockedRaised = { raised, layers: await layersAre(page, 0), height: await heightOf(page) };
      expect.soft(dockedRaised.raised && dockedRaised.layers && dockedRaised.height === null, `a raised Sheet docked leaves Back nothing to lower: ${JSON.stringify(dockedRaised)}`).toBe(true);
    });

    test("search opens a hidden panel and fills it", async ({ page, baseURL, app }) => {
      void app;
      await open(page, baseURL!);
      await page.locator("[data-sheet-hide]").click();
      await page.locator(SEARCH).click();
      const searchHidden = { search: await page.locator("#atc-search").isVisible(), sheet: await page.locator(SHEET).isVisible() };
      expect(searchHidden.search && searchHidden.sheet, `search opens a hidden panel and fills it: ${JSON.stringify(searchHidden)}`).toBe(true);
    });

    test("Hide gives the focus to Show, and Show to Hide", async ({ page, baseURL, app }) => {
      void app;
      await open(page, baseURL!);
      await page.locator("[data-sheet-hide]").focus();
      await page.keyboard.press("Enter");
      const shown = await waitForTruthy(page, `document.activeElement.matches("[data-sheet-show]")`, 3_000).then(() => true, () => false);
      await page.keyboard.press("Enter");
      const focusSwapped = { shown, hide: await waitForTruthy(page, `document.activeElement.matches("[data-sheet-hide]")`, 3_000).then(() => true, () => false) };
      expect(focusSwapped.shown && focusSwapped.hide, `Hide gives the focus to Show, and Show to Hide: ${JSON.stringify(focusSwapped)}`).toBe(true);
    });

    test("Hide closes the menu with the panel, and its entry", async ({ page, baseURL, app }) => {
      void app;
      await open(page, baseURL!);
      await openMenu(page);
      await page.locator("[data-sheet-hide]").click();
      expect.soft(await layersAre(page, 0), "Hide closes the menu with the panel, and its entry").toBe(true);
      await page.locator(MENU).click();
      await expect.soft(page.locator("section[aria-label='Menu']"), "... so the menu's button opens it at once").toBeVisible({ timeout: 5_000 });
    });

    test("airports: the World map's list of airports in view", async ({ page, baseURL, app }) => {
      void app;
      await airportsChecks(page, baseURL!, "1280x800", false);
    });

    for (const feed of ["stale", "offline"]) {
      test(`notices: a feed that is ${feed}`, async ({ page, baseURL, app }) => {
        void app;
        await noticeChecks(page, baseURL!, "1280x800", feed, false);
      });
    }
  });
});

test.describe("the notice strip's most urgent of two", () => {
  test.use({ ...PHONE, reducedMotion: "reduce", permissions: ["notifications"] });
  test("an emergency stands before an offline feed, then each is dismissed in turn", async ({ page, baseURL, app }) => {
    void app;
    await page.addInitScript(() => {
      (window as unknown as { Notification: unknown }).Notification = Object.assign(function () {}, { permission: "granted", requestPermission: async () => "granted" });
      localStorage.setItem("atc-alerts", "on");
    });
    await page.goto(`${baseURL}/?fixture=1&feed=offline&alerts=emergency`);
    const kind = () => page.locator("[data-notice]").first().getAttribute("data-notice", { timeout: 2_000 }).catch(() => null);
    const said = await waitForTruthy(page, `document.querySelector("[data-notice]")?.dataset.notice === "emergency"`, 30_000).then(() => true, () => false);
    expect.soft(said, `an emergency stands before an offline feed: ${await kind()}`).toBe(true);
    await page.locator("[data-notice] button").click();
    expect.soft(await kind(), "... and the feed's notice is under it once that is dismissed").toBe("feed");
    expect.soft(await page.evaluate(() => document.activeElement!.matches("[data-notice] button")), "... with the focus on the button that dismisses it").toBe(true);
    await page.keyboard.press("Enter");
    const lastDismissed = { settled: await waitForTruthy(page, `!document.querySelector("[data-notice]") && document.activeElement.matches("[data-open-menu]")`, 5_000).then(() => true, () => false), notices: await page.locator("[data-notice]").count(), focus: await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 80)) };
    expect.soft(lastDismissed.settled, `... and the last one dismissed leaves it on the menu's button: ${JSON.stringify(lastDismissed)}`).toBe(true);
  });
});

/** The World map with nothing picked: the airports in view (the smoke's airports part, at one size). */
async function airportsChecks(page: Page, baseURL: string, name: string, phone: boolean) {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page, baseURL, "fixture=1#map=7/33.6/-84.4");
  await page.evaluate(`(${GLOBE}.map.jumpTo({ center: [-95, 36], zoom: 4 }), 0)`);
  await page.locator("[data-airports] li").nth(10).waitFor({ state: "attached", timeout: 20_000 });
  const pane = page.locator("section[aria-label='World map']");
  const read = () =>
    pane.evaluate((el) => ({
      title: el.querySelector("h2")!.textContent,
      sub: el.querySelector("h2 + p")!.textContent,
      rows: [...el.querySelectorAll("[data-airports] button")].map((b) => {
        const n = /([\d,]+) aircraft/.exec(b.textContent!);
        return { code: b.firstChild!.textContent, n: n ? Number(n[1].replace(",", "")) : -1 };
      }),
    }));
  // The rows' counts come with the map's next read of the traffic in view.
  await expect.poll(async () => (await read()).rows.some((r) => r.n > 0), { message: `${name}: the rows count their aircraft`, timeout: 20_000 }).toBe(true);
  const wide = await read();
  expect.soft(wide.title === `${wide.rows.length} airports` && /aircraft/.test(wide.sub!), `${name}: the map's title row counts the airports and the aircraft in view: ${JSON.stringify({ title: wide.title, sub: wide.sub })}`).toBe(true);
  expect.soft(wide.rows.length > 10 && wide.rows.some((r) => r.n > 0) && wide.rows.every((r, i) => !i || wide.rows[i - 1].n >= r.n), `${name}: its list is every airport in view, the busiest first: ${JSON.stringify(wide.rows.slice(0, 6))}`).toBe(true);
  if (phone) {
    await page.getByRole("button", { name: "Airports", exact: true }).click();
    const airports = { height: await heightIs(page, "half"), first: await page.locator("[data-airports] button").first().isVisible() };
    expect.soft(airports.height && airports.first, `Airports raises the list to Half: ${JSON.stringify(airports)}`).toBe(true);
  }
  await page.evaluate(`(${GLOBE}.map.jumpTo({ center: [-97, 32.8], zoom: 8 }), 0)`);
  // The list is the map's next read of the airports in view: DFW listed, fewer than before.
  await expect.soft.poll(async () => { const r = await read(); return r.rows.length > 0 && r.rows.length < wide.rows.length && r.rows.some((x) => x.code === "DFW"); }, { message: `${name}: the list follows the map`, timeout: 15_000 }).toBe(true);
  const near = await read();
  expect.soft(near.rows.length > 0 && near.rows.length < wide.rows.length && near.rows.some((r) => r.code === "DFW"), `${name}: the list follows the map: ${JSON.stringify(near.rows)}`).toBe(true);
  await page.locator("[data-airports] button", { hasText: "DFW" }).first().evaluate((el: HTMLElement) => el.click());
  await expect.soft(page.locator(".atc-title", { hasText: "DFW" }), `${name}: a row flies there`).toBeAttached({ timeout: 60_000 });
}

/** The one notice strip under the top bar, for a feed that is `feed`. */
async function noticeChecks(page: Page, baseURL: string, name: string, feed: string, phone: boolean) {
  await open(page, baseURL, `fixture=1&feed=${feed}`);
  const strip = page.locator("[data-notice]");
  await strip.waitFor({ timeout: 10_000 }).catch(() => {});
  expect.soft((await strip.count()) === 1 && (await strip.getAttribute("data-notice")) === "feed" && (await page.locator("[role='status'] [data-notice]").count()) === 1, `${name}: a feed that is ${feed} is said under the top bar, as a status`).toBe(true);
  const under = await strip.evaluate((el) => Math.round(el.getBoundingClientRect().top - document.querySelector("[data-top-bar]")!.getBoundingClientRect().bottom));
  const button = (await strip.getByRole("button", { name: "Dismiss" }).boundingBox())!;
  expect.soft(under === 8 && button.width >= 44 && button.height >= 44, `${name}: ... 8 px under it, with a 44 px button to dismiss it: ${under} ${JSON.stringify(button)}`).toBe(true);
  if (phone) {
    await sheetTo(page, "full");
    expect.soft(await top(page), "Full stops short of the notice").toBeGreaterThanOrEqual((await bottomOf(page, "[data-notice]")) + 15);
    await sheetTo(page, "tucked");
  }
  await strip.getByRole("button", { name: "Dismiss" }).click();
  await expect(strip).toHaveCount(0);
  // Measures time: gone at once, it must not come back while the feed is still stale, so this waits out a span.
  await page.waitForTimeout(STALE_HOLD_MS);
  expect.soft(await strip.count(), `${name}: dismissed, it stays gone while it is still so`).toBe(0);
}
