import { readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { searchFor } from "../../scripts/lib/sheet.mjs";
import { DIORAMA, GLOBE, JOURNEY_EXPR, truthy } from "../support/fiber";
import { expect, test } from "../support/test";
import { poll } from "../support/app";
import { stubFlightLookup } from "../support/stubs";

/**
 * The page before the World map is made (the start part of scripts/smoke-graphics.mjs, deleted in d686c9d), held there: the two timers that
 * make it due (atc-app.tsx, MAP_DUE_MS and MAP_AFTER_MS) never fire, so what makes the map here is what the reader
 * does, and what does not leaves none. Each smoke check keeps its name, as the message of an expect.soft; every
 * page opens at the smoke's own address, with no `fps=hold`.
 */

const APP = readFileSync(path.join(__dirname, "..", "..", "src", "components", "atc-app.tsx"), "utf8");
const MAP_TIMERS = ["MAP_DUE_MS", "MAP_AFTER_MS"].map((name) => {
  const ms = new RegExp(`const ${name} = ([0-9]+);`).exec(APP);
  if (!ms) throw new Error(`atc-app.tsx names no ${name}`);
  return Number(ms[1]);
});

/** An init script: setTimeout with either delay never fires. */
const HOLD_MAP = `(${(held: number[]) => {
  const timers = window.setTimeout.bind(window);
  window.setTimeout = ((f: TimerHandler, ms?: number, ...args: unknown[]) => (held.includes(ms ?? 0) ? 0 : timers(f, ms, ...args))) as typeof window.setTimeout;
}})(${JSON.stringify(MAP_TIMERS)})`;

const WIDE = { viewport: { width: 1440, height: 900 } };
const FAR = { callsign: "QXE2190", registration: null, typeCode: "E170", hex: "a1b2c3", latitude: 46.2, longitude: -112.4, altitudeFt: 31000, groundSpeedKt: 440, route: null };

const drawn = async (page: Page) => expect(await truthy(page, `!!${DIORAMA}`, 60_000), "the Diorama's scene is made").toBe(true);
/** The Diorama's view now: its labels' placing, which a zoom moves. */
const viewNow = (page: Page): Promise<string> => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".scene-label")].map((l) => l.style.transform).join("|"));
const made = (page: Page): Promise<boolean> => page.evaluate(`!!${GLOBE}`);
const onMap = (page: Page): Promise<boolean> => page.evaluate(() => document.querySelector("main")!.hasAttribute("data-on-map"));
const shownSoon = (page: Page): Promise<boolean> => page.locator("main[data-on-map]").waitFor({ timeout: 20_000 }).then(() => true, () => false);

/** Opens `path` with the map's timers held, once its first view is up and the Diorama drawn. */
async function held(page: Page, path: string): Promise<void> {
  await page.addInitScript(HOLD_MAP);
  await page.goto(path);
  // A hash that names a view opens the World map, whose Sheet has no movements; a flight in the address opens its card in their place.
  await page.locator("#movements-rows li, main[data-on-map], section[aria-label^='Selected flight']").first().waitFor({ state: "attached", timeout: 60_000 });
  await drawn(page);
}

test.describe("before the World map is made", () => {
  test.use(WIDE);

  // An address's hash: what of it is kept, and whether the map is made for it.
  for (const [hash, kept, named] of [
    ["#map=NaN/NaN/NaN", "", false],
    ["#map=7/33.6/-84.4/NaN", "", false],
    ["#map=7/33.6/-84.4/30/90", "", false],
    ["#map=7/33.6", "", false],
    ["#x=1&map=7/33.6/-84.4/30/NaN&y=2", "#x=1&y=2", false],
    ["#x=1", "#x=1", false],
    ["#map=7/33.6/-84.4", null, true],
  ] as const) {
    const name = `before the map is made, ${hash} ${named ? "has it made at once" : `leaves "${kept}" in the address, and makes no map`}`;
    test(name, async ({ app }) => {
      const { page } = app;
      await held(page, `/?fixture=1&airline=DAL${hash}`);
      if (named) {
        expect.soft(await shownSoon(page), name).toBe(true);
      } else {
        const now = new URL(page.url());
        expect.soft({ hash: now.hash, search: now.search, made: await made(page), onMap: await onMap(page) }, name).toEqual({ hash: kept, search: "?fixture=1&airline=DAL", made: false, onMap: false });
      }
    });
  }

  test("Share, with a bad hash in the address it opened on; then the hash edited", async ({ app, baseURL }) => {
    const { page } = app;
    await held(page, "/?fixture=1#map=NaN/NaN/NaN");
    await page.getByRole("button", { name: "Share this view" }).click();
    const link = await page.locator("section[aria-label='Share this view']").getByLabel("Link to this view").inputValue();
    expect.soft({ link, hash: new URL(link).hash, fromHere: link.startsWith(`${baseURL}/?fixture=1`), made: await made(page) }, "before the map is made, Share's link carries no hash").toEqual({ link, hash: "", fromHere: true, made: false });
    await page.evaluate(() => (window as unknown as { next?: { router?: { refresh(): void } } }).next?.router?.refresh());
    // Measures time: a 2 s window after the refresh in which the bad hash must not come back.
    await page.waitForTimeout(2000);
    expect.soft(page.url(), "... and a refresh of the router does not bring the bad one back").not.toContain("NaN");
    await page.evaluate(() => (location.hash = "#map=NaN/1/2"));
    await poll(() => page.evaluate(() => location.hash), (h) => h === "", { timeout: 10_000, what: "the typed bad hash cleared" }).catch(() => {});
    const typed = page.url();
    expect.soft({ typed, hash: new URL(typed).hash, made: await made(page) }, "... nor does one typed in stay").toEqual({ typed, hash: "", made: false });
    await page.evaluate(() => (location.hash = "#map=7/33.6/-84.4"));
    expect.soft(await shownSoon(page), "... while one that names a view opens the map on it").toBe(true);
  });

  test("a pick of another airport", async ({ app }) => {
    const { page } = app;
    // What needs the map before it is made has it made, and is done then.
    await held(page, "/?fixture=1");
    await page.getByRole("button", { name: /change airport/ }).click();
    await page.getByRole("combobox", { name: /Search airports/ }).fill("btp");
    await page.locator(".popover-panel [role=option]").first().click();
    expect.soft(await shownSoon(page), "before the map is made, a pick of another airport flies the map there").toBe(true);
    await page.locator("main:not([data-on-map]) .atc-title", { hasText: "BTP" }).waitFor({ timeout: 60_000 }).catch(() => {});
    expect.soft({ onMap: await onMap(page), airport: new URL(page.url()).searchParams.get("airport") }, "... and lands").toEqual({ onMap: false, airport: "btp" });
  });

  test("zooming out", async ({ app }) => {
    const { page } = app;
    await held(page, "/?fixture=1");
    const zoom = page.getByRole("button", { name: "Zoom out" });
    // A click at a time, each given until the Diorama's view has moved (or the map shows) before the next.
    for (let i = 0; i < 12 && !(await onMap(page)); i++) {
      const before = await viewNow(page);
      await zoom.click();
      await poll(async () => ({ view: await viewNow(page), map: await onMap(page) }), (s) => s.map || s.view !== before, { timeout: 10_000, what: "the zoom out to move the view" }).catch(() => {});
    }
    expect.soft(await shownSoon(page), "before the map is made, zooming out past the Diorama's farthest goes to it").toBe(true);
  });

  test("search's Follow on map", async ({ app }) => {
    const { page } = app;
    await stubFlightLookup(page, FAR.callsign, FAR);
    await page.addInitScript(HOLD_MAP);
    await page.goto("/?fixture=1");
    await drawn(page);
    await searchFor(page, FAR.callsign);
    const offered = await page.locator("[role='option']", { hasText: "Follow on map" }).waitFor({ timeout: 60_000 }).then(() => true, () => false);
    if (offered) await page.locator("#atc-search").press("Enter");
    // Which half failed, when one does: the offer never came, or it came and the map was not shown.
    const shown = offered && (await shownSoon(page));
    expect.soft({ offered, shown }, "before the map is made, the search offers to follow a flight on it, and does").toEqual({ offered: true, shown: true });
  });

  test("the journey's recording followed out of Atlanta", async ({ app }) => {
    test.setTimeout(300_000);
    const { page } = app;
    // Nothing has the map made until the flight climbs past the Diorama.
    await held(page, "/?fixture=journey&flight=DAL1947&fixtureFrom=76");
    const flight = page.locator("section[aria-label^='Selected flight']");
    await flight.locator("h2", { hasText: "DAL1947" }).waitFor({ timeout: 60_000 });
    await flight.getByRole("button", { name: "Follow this flight" }).last().click();
    await truthy(page, `!!${JOURNEY_EXPR}`, 10_000);
    type Followed = { stage: string | null; hex: string | null; map: boolean; onMap: boolean };
    const followed = (): Promise<Followed> => page.evaluate(`(() => { const j = ${JOURNEY_EXPR}; return { stage: j ? j.stage : null, hex: j ? j.hex : null, map: !!${GLOBE}, onMap: document.querySelector("main").hasAttribute("data-on-map") }; })()`);
    const start = await followed();
    expect.soft({ stage: start.stage, hex: !!start.hex, map: start.map, onMap: start.onMap }, "before the map is made, a flight is followed in the Diorama, with no map").toEqual({ stage: "origin", hex: true, map: false, onMap: false });
    const seen = [start];
    // Measures time: every state on the way is sampled, 150 ms apart, to hold the flight followed all the way.
    for (const end = Date.now() + 90_000; Date.now() < end && !seen.at(-1)!.onMap; await page.waitForTimeout(150)) seen.push(await followed());
    const over = seen.at(-1)!;
    expect.soft(over, "... its climb past the Diorama's farthest has the map made").toMatchObject({ map: true });
    expect.soft(seen.filter((s) => s.hex !== start.hex || !s.hex), "... with the flight followed all the way").toEqual([]);
    const card = page.locator("section[aria-label^='Followed flight']");
    await card.waitFor({ timeout: 10_000 }).catch(() => {});
    const text = await card.innerText({ timeout: 1000 }).catch(() => "");
    expect.soft({ stage: over.stage, onMap: over.onMap, card: /DAL1947/.test(text) }, "... and hands over to the map, which follows it").toEqual({ stage: "map", onMap: true, card: true });
  });
});

test.describe("a map that cannot be made", () => {
  test.use(WIDE);
  // MapLibre's own failure to get a context is logged (and the page's "atc: map failed to start"): what is let
  // through, so only uncaught errors count.
  test.use({ cleanConsole: false });

  test("with a map that cannot be made, a pick of another airport still switches to it", async ({ app, consoleProblems }) => {
    test.setTimeout(240_000);
    const { page } = app;
    // A map that cannot be made is offered for nothing.
    await page.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: Parameters<HTMLCanvasElement["getContext"]>) {
        return this.classList.contains("maplibregl-canvas") ? null : get.apply(this, args);
      } as typeof HTMLCanvasElement.prototype.getContext;
    });
    await page.goto("/?fixture=1");
    await drawn(page);
    // The pick is made once the map has tried to start and failed (atc-app.tsx logs it).
    await poll(async () => consoleProblems.some((p) => /map failed to start/.test(p)), Boolean, { timeout: 60_000, what: "the map's failure to start" });
    await page.getByRole("button", { name: /change airport/ }).click();
    await page.getByRole("combobox", { name: /Search airports/ }).fill("btp");
    await page.locator(".popover-panel [role=option]").first().click();
    const switched = await page.locator(".atc-title", { hasText: "BTP" }).waitFor({ timeout: 30_000 }).then(() => true, () => false);
    expect.soft(switched, "with a map that cannot be made, a pick of another airport still switches to it").toBe(true);
    expect(consoleProblems.filter((p) => p.startsWith("pageerror:")), "no uncaught page error").toEqual([]);
  });
});
