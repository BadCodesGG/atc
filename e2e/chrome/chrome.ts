import type { BrowserContextOptions, Page } from "@playwright/test";
import { poll, settled } from "../support/app";
import { DIORAMA, EN_ROUTE, GLOBE, JOURNEY_EXPR } from "../support/fiber";

/**
 * What the chrome specs (search, the menu, My location and Overhead, Back and Forward, the Sheet, phone and
 * desktop layout, the keyboard) share. The Sheet's own drivers are scripts/lib/sheet.mjs's, shared with the other
 * specs. What only the page's objects know (the map, the Diorama's scene, the journey, the En-route view) comes from
 * support/fiber.ts, re-exported here under the names these specs use.
 */

export { CAMERAS, CARD, closeMenu, FOLLOW, HANDLE, heightIs, heightOf, layersAre, MENU, openMenu, press, pressInMenu, ROWS, SEARCH, searchFor, sheetTo } from "../../scripts/lib/sheet.mjs";
export { EN_ROUTE, GLOBE };
export { settled, steady } from "../support/app";
/** The Diorama's scene (its composer and renderer), found from the model's own element. */
export const SCENE = DIORAMA;
/** The journey, or null with none. */
export const JOURNEY = JOURNEY_EXPR;

/** A phone held upright, as the smokes size one. */
export const PHONE: BrowserContextOptions = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };


/**
 * The radar's index answered with nothing current: the notice strip says the radar is unavailable, as with the service
 * down, but with no failed request in the console. The smokes aborted it, which logs a load failure.
 */
export async function noRadar(page: Page): Promise<void> {
  await page.route(/rainviewer\.com/, (route) => route.fulfill({ json: {} }));
}

/** Uncaught page errors from now on: what the smokes held every page to. */
export function pageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e).split("\n")[0]));
  return errors;
}

/** How many layers the history entry the browser is on was made for (page-layers.ts). */
export const depthOf = (page: Page): Promise<number | null> => page.evaluate(() => (history.state as { atcLayers?: number } | null)?.atcLayers ?? 0).catch(() => null);

/** The address as the page has it: path, query and hash. */
export const addressOf = (page: Page): Promise<string> => page.evaluate(() => location.pathname + location.search + location.hash);

/** Evaluates `expression` in the page until it is truthy, every 200 ms; throws, naming it, after `timeout` ms. */
export const waitForTruthy = (page: Page, expression: string, timeout: number): Promise<true> =>
  poll(() => page.evaluate(expression), Boolean, { timeout, every: 200, what: expression.slice(0, 120) }).then(() => true);

/** Back in the browser, then the chrome at rest. */
export async function back(page: Page): Promise<void> {
  await page.goBack({ waitUntil: "commit", timeout: 5_000 }).catch(() => {});
  await settled(page);
}

/** Forward in the browser, then the chrome at rest. */
export async function forward(page: Page): Promise<void> {
  await page.goForward({ waitUntil: "commit", timeout: 5_000 }).catch(() => {});
  await settled(page);
}

/** Escape pressed, then the chrome at rest. */
export async function escape(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await settled(page);
}

/** The map's centre, zoom, bearing and pitch, to the last digit; null before the map is made. */
export const viewOf = (page: Page): Promise<string | null> =>
  page.evaluate(`(() => { const g = ${GLOBE}; if (!g) return null; const m = g.map; return JSON.stringify([m.getCenter().lng, m.getCenter().lat, m.getZoom(), m.getBearing(), m.getPitch()]); })()`).catch(() => null) as Promise<string | null>;

/**
 * The map's view once it has stopped moving: the same, to the last digit, on two reads half a second apart. A pick
 * or a Sheet's move eases the map, which a loaded machine draws slowly, so a fixed sleep can read it mid-ease.
 */
export async function settledView(page: Page, timeout = 20_000): Promise<string | null> {
  let last: string | null = null;
  return poll(
    async () => {
      const now = await viewOf(page);
      const same = now !== null && now === last;
      last = now;
      return same ? now : "";
    },
    (v) => !!v,
    { timeout, every: 500, what: "the map's view to settle" },
  );
}

/** Once the map is made and has drawn its traffic. */
export const waitForTraffic = (page: Page, timeout = 60_000): Promise<unknown> => poll(() => page.evaluate(`(() => { const g = ${GLOBE}; return !!g && g.drawn.length > 0; })()`), (v) => v === true, { timeout, what: "the map's traffic" });

/** Once the Diorama's scene is made and its movements are listed (the smokes' open() for an airport). */
export const waitForScene = (page: Page, timeout = 60_000): Promise<unknown> =>
  poll(() => page.evaluate(`!!${SCENE} && !!document.querySelector("#movements-rows li")`), (v) => v === true, { timeout, what: "the Diorama and its movements" });

