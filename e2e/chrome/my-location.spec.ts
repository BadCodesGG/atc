import type { Page } from "@playwright/test";
import { selectOnMap } from "../support/fiber";
import { CALLSIGN, HEX, stubEnRouteFlight } from "../support/stubs";
import { expect, test } from "../support/test";
import { depthOf, EN_ROUTE, GLOBE, settled, settledView, steady, waitForTruthy } from "./chrome";

/**
 * My location and Overhead (J12), on the frozen fixture (its ATL region): with geolocation granted at a position
 * near ATL, the button flies the map there and draws the dot; the Sheet lists the airborne aircraft around it nearest
 * first, more with a wider circle; a row picks its aircraft; the address stays on the place before, and neither it, a
 * share link, storage nor any request holds the position. Denied, the Sheet says how to allow it. Back and Escape
 * close Overhead, one entry; a flight followed in a Diorama or an En-route 3D camera comes back with "Back to" it.
 * With the browser's geolocation stood in for: a rough fix, a failed one and Try again, an empty circle, a lost
 * signal, "Filters hide N" with Show all, and the cut to the reader under reduced motion. The button at 320, 390 and
 * 440 wide in every Theme. Ported from scripts/smoke-my-location.mjs; map tiles are stubbed.
 */

/** A fixture position near ATL, just north of the field. */
const HERE = { latitude: 33.6807, longitude: -84.4277, accuracy: 30 };
/** The place the page opens on, which the address keeps from the tap on. */
const VIEW = "#map=6/33.6/-84.4";
const MILE_M = 1609.344;
/** The position's digits as anything written could carry them. */
const DIGITS = ["33.6807", "33.681", "33.68", "-84.4277", "-84.428", "-84.42"];
const leaks = (text: string) => {
  let t = text;
  try {
    t = decodeURIComponent(text);
  } catch {}
  return DIGITS.filter((d) => t.includes(d));
};
const BLUE: Record<string, string> = {
  light: "rgb(26, 115, 232)",
  dark: "rgb(76, 155, 255)",
  satellite: "rgb(61, 139, 255)",
};
const GRANTED = { geolocation: HERE, permissions: ["geolocation", "clipboard-read", "clipboard-write"] };

/** Tiles from elsewhere answered empty, so a run needs no network for them. */
async function stubTiles(page: Page) {
  await page.route(/\.(pbf|mvt|png|jpg|jpeg|webp)(\?.*)?$/, (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return route.fallback();
    return route.fulfill({ status: 204, body: "" });
  });
}

/**
 * The browser's geolocation stood in for, driven from the spec: window.__geo.fix(lat, lon, accuracy) answers every
 * watch with a position, window.__geo.fail(code) with an error (1 denied, 2 unavailable, 3 timed out).
 */
function fakeGeolocation() {
  type Watch = { ok: (p: unknown) => void; no?: (e: unknown) => void };
  const watchers = new Map<number, Watch>();
  let next = 1;
  const position = (latitude: number, longitude: number, accuracy: number) => ({ coords: { latitude, longitude, accuracy, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: Date.now() });
  const error = (code: number) => ({ code, message: "e2e", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
  const geo = {
    watchPosition: (ok: Watch["ok"], no: Watch["no"]) => (watchers.set(next, { ok, no }), next++),
    clearWatch: (id: number) => void watchers.delete(id),
    getCurrentPosition: (_ok: unknown, no?: (e: unknown) => void) => no?.(error(2)),
  };
  Object.defineProperty(Navigator.prototype, "geolocation", { get: () => geo, configurable: true });
  (window as unknown as { __geo: unknown }).__geo = {
    watching: () => watchers.size,
    fix: (lat: number, lon: number, accuracy: number) => [...watchers.values()].forEach((w) => w.ok(position(lat, lon, accuracy))),
    fail: (code: number) => [...watchers.values()].forEach((w) => w.no?.(error(code))),
  };
}

/** Opens the map at VIEW, with tiles stubbed (and the stand-in with `fake`); returns every URL the page asks for. */
async function opened(app: { open: (q: string, o: { hash: string; hold: boolean }) => Promise<void>; waitForMap: () => Promise<void> }, page: Page, { theme = "light", fake = false, query = "" } = {}): Promise<string[]> {
  if (fake) await page.addInitScript(fakeGeolocation);
  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  await stubTiles(page);
  await app.open(`fixture=1${theme === "light" ? "" : `&theme=${theme}`}${query}`, { hash: VIEW, hold: false });
  await app.waitForMap();
  await settled(page, 30_000);
  await settledView(page);
  return requests;
}

/** Taps My location and waits for the stand-in to be watched. */
async function tapFake(page: Page) {
  await page.locator("[data-my-location]").click();
  await waitForTruthy(page, "window.__geo.watching() > 0", 10_000);
}

/** The distances the list shows, metres, in its order. */
const distances = (page: Page) => page.$$eval("[data-overhead-list] [data-row] [data-distance]", (els) => els.map((e) => Number(e.getAttribute("data-distance"))));
const sorted = (xs: number[]) => xs.every((d, i) => i === 0 || d >= xs[i - 1]);
const overheadOpen = (page: Page) => page.locator("[data-overhead]").count().then((n) => n > 0);

test.describe("My location and Overhead, granted, docked", () => {
  test.use({ viewport: { width: 1440, height: 900 }, ...GRANTED });

  test("the button, the dot, the list in order, the radius, a pick, and nothing written holds the position", async ({ app, page }) => {
    const requests = await opened(app, page);
    const button = page.locator("[data-my-location]");
    const placeBefore = await page.evaluate(() => window.location.hash);
    const box = await button.boundingBox();
    expect.soft(box && [Math.round(box.width), Math.round(box.height)], "the button shows, 44px").toEqual([44, 44]);
    await button.click();
    await expect.soft(page.locator("[data-here-dot]"), "the map draws the dot").toHaveCount(1, { timeout: 30_000 });
    await expect.soft(page.locator("[data-overhead='on']"), "the Sheet shows Overhead").toHaveCount(1, { timeout: 15_000 });
    await expect.poll(async () => (await distances(page)).length, { message: "Overhead lists aircraft", timeout: 30_000 }).toBeGreaterThan(0);
    const at10 = await steady(() => distances(page), "Overhead's list at 10 mi");
    expect.soft(at10.length > 0 && sorted(at10) && at10.every((d) => d <= 10 * MILE_M), `Overhead lists aircraft within 10 mi, nearest first: ${JSON.stringify(at10.map(Math.round))}`).toBe(true);
    await page.locator("select[aria-label='Within']").selectOption("50");
    await expect.soft.poll(async () => (await distances(page)).length, { message: "a 50 mi circle lists more", timeout: 15_000 }).toBeGreaterThan(at10.length);
    const at50 = await steady(() => distances(page), "Overhead's list at 50 mi");
    expect.soft(at50.length > at10.length && sorted(at50) && at50.every((d) => d <= 50 * MILE_M), `a 50 mi circle lists more, still nearest first: ${at10.length} then ${at50.length}`).toBe(true);
    // The map done moving to the reader, and whatever it writes of its view written.
    await settledView(page);
    await settled(page);
    const address = page.url();
    expect.soft(new URL(address).hash, "the address stays on the place before the tap").toBe(placeBefore);
    expect.soft(leaks(address), "the address never holds the position").toEqual([]);
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie);
    expect.soft(leaks(stored), "storage never holds the position").toEqual([]);
    await page.getByRole("button", { name: "Share this view" }).click();
    const share = page.locator("section[aria-label='Share this view']");
    const link = await share.getByLabel("Link to this view").inputValue({ timeout: 10_000 });
    const note = await share.locator("[data-share-location]").innerText({ timeout: 5_000 });
    await page.keyboard.press("Escape");
    expect.soft(leaks(link), `a share link never holds the position: ${link}`).toEqual([]);
    expect.soft(note, "the share panel says the position is not in the link").toContain("not in the link");
    const first = page.locator("[data-overhead-list] [data-row]").first();
    const id = await first.getAttribute("data-row");
    await first.click();
    expect.soft(id, "a row names its aircraft").not.toBeNull();
    await expect.soft(page.locator("section[aria-label^='Selected flight']"), "a row picks that aircraft, its card opens").toHaveCount(1, { timeout: 15_000 });
    const sent = requests.filter((u) => leaks(u).length);
    const cells = requests.filter((u) => u.includes("/api/region")).map((u) => new URL(u).searchParams);
    expect.soft(sent.slice(0, 3), "no request holds the position").toEqual([]);
    expect.soft(cells.every((q) => Number(q.get("lat")) % 4 === 0 && Number(q.get("lon")) % 4 === 0), `the feed is asked for cell centres only (${cells.length} region reads)`).toBe(true);
  });

  test("docked, Overhead is one entry that Escape and Back close", async ({ app, page, baseURL }) => {
    await opened(app, page);
    const before = await depthOf(page);
    await page.locator("[data-my-location]").click();
    await page.locator("[data-overhead='on']").waitFor({ timeout: 30_000 });
    await settled(page);
    const open = await depthOf(page);
    expect.soft((await overheadOpen(page)) && open === before! + 1, `docked, Overhead is one history entry: ${before} then ${open}`).toBe(true);
    await page.keyboard.press("Escape");
    await settled(page);
    expect.soft(!(await overheadOpen(page)) && (await depthOf(page)) === before && (await page.locator("[data-here-dot]").count()) === 0, `Escape closes Overhead, its entry gone: ${await depthOf(page)}`).toBe(true);
    await page.locator("[data-my-location]").click();
    await page.locator("[data-overhead='on']").waitFor({ timeout: 30_000 });
    await settled(page);
    await page.goBack({ waitUntil: "commit", timeout: 5_000 }).catch(() => {});
    await settled(page);
    expect.soft(page.url().startsWith(baseURL!) && !(await overheadOpen(page)) && (await depthOf(page)) === before, `Back closes Overhead and stays on the site: ${page.url()}`).toBe(true);
  });

  test.describe("under reduced motion", () => {
    test.use({ reducedMotion: "reduce" });
    test("the map cuts to the reader, with no zoom between", async ({ app, page }) => {
      await opened(app, page);
      await page.evaluate(`(() => { const m = ${GLOBE}.map; window.__zooms = []; m.on("move", () => window.__zooms.push(m.getZoom())); })()`);
      await page.locator("[data-my-location]").click();
      await page.locator("[data-here-dot]").waitFor({ state: "attached", timeout: 30_000 });
      await settledView(page);
      const zooms = ((await page.evaluate("window.__zooms")) as number[] | null) ?? [];
      const between = zooms.filter((z) => z > 6.05 && z < 8.95);
      expect(zooms.length > 0 && between.length === 0 && Math.abs(Math.max(...zooms) - 9) < 0.05, `reduced motion, the map cuts to the reader with no zoom between: ${JSON.stringify(zooms.slice(0, 6).map((z) => z.toFixed(2)))}`).toBe(true);
    });
  });

  test.describe("with filters on", () => {
    test("Overhead says how many the filters hide, and Show all lists them", async ({ app, page }) => {
      await opened(app, page, { query: "&mil=1" });
      await page.locator("[data-my-location]").click();
      await expect(page.locator("[data-filters-hide]"), "the filters hide aircraft, and Overhead says how many").toHaveText(/Filters hide [1-9]\d* aircraft/, { timeout: 30_000 });
      await page.getByRole("button", { name: "Show all" }).click();
      await expect.soft(page.locator("[data-filters-hide]"), "Show all: the note goes").toHaveCount(0);
      await expect.soft.poll(() => page.locator("[data-overhead-list] [data-row]").count(), { message: "Show all lists them" }).toBeGreaterThan(0);
    });
  });

  test("in a Diorama follow, My location sets the flight aside, and Back to it lands again, still followed", async ({ app, page }) => {
    await stubTiles(page);
    await app.open("fixture=1", { hold: false });
    const card = "section[aria-label^='Selected flight']";
    await page.locator("#movements-rows button").first().waitFor({ timeout: 60_000 });
    await settled(page, 30_000);
    await page.locator("#movements-rows button").first().click();
    await page.locator(card).getByRole("button", { name: "Follow this flight" }).click({ timeout: 15_000 });
    const followed = () => page.locator(`${card} [data-follow='on']`).count().then((n) => n > 0);
    await page.locator(`${card} [data-follow='on']`).waitFor({ timeout: 15_000 });
    const name = (await page.locator(`${card} h2`).first().innerText()).trim();
    await page.locator("[data-my-location]").click();
    await app.waitForMap();
    const backButton = page.locator("[data-back-from-here]");
    await backButton.waitFor({ timeout: 30_000 });
    const label = await backButton.innerText();
    expect.soft(label.startsWith("Back to ") && !/Back to [A-Z]{3}$/.test(label), `in a Diorama follow, the map goes out over the reader with Back to the flight: ${name} | ${label}`).toBe(true);
    await backButton.click();
    await page.locator("main:not([data-on-map])").waitFor({ timeout: 45_000 });
    await page.locator(`${card} [data-follow='on']`).waitFor({ timeout: 30_000 });
    expect.soft(!(await app.onMap()) && (await followed()) && !(await overheadOpen(page)), `Back to the flight lands in its Diorama, still following it: ${name}`).toBe(true);
  });
});

test.describe("My location, an En-route 3D camera @gpu", () => {
  test.use({ viewport: { width: 1440, height: 900 }, ...GRANTED });

  test("Chase gives way to the flat map over the reader, and Back to the flight gives Chase back", async ({ app, page }) => {
    await stubTiles(page);
    await stubEnRouteFlight(page);
    await app.open("fixture=1", { hash: "#map=7/33.6/-84.4" });
    await app.waitForMap();
    await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
    await app.follow();
    await app.enRouteCameras.waitFor({ timeout: 30_000 });
    await app.enRouteCameras.getByRole("button", { name: "Chase", exact: true }).click();
    await app.waitForMapState((s) => s.camera === "chase", { timeout: 15_000, what: "Chase" });
    await page.locator("[data-my-location]").click();
    await page.locator("[data-here-dot]").waitFor({ state: "attached", timeout: 30_000 });
    await page.locator("[data-back-from-here]").waitFor({ timeout: 30_000 });
    await expect.soft.poll(async () => ((await page.evaluate(EN_ROUTE)) as { camera: string } | null)?.camera, { message: "an En-route 3D camera gives way to the flat map over the reader", timeout: 15_000 }).toBe("map");
    const label = await page.locator("[data-back-from-here]").innerText();
    expect.soft(label, "with Back to the flight").toBe(`Back to ${CALLSIGN}`);
    await page.locator("[data-back-from-here]").click();
    await app.waitForMapState((s) => s.camera === "chase", { timeout: 15_000, what: "Chase again" });
    await expect.soft(app.journeyCard, "the journey still on").toHaveCount(1);
    expect.soft(await overheadOpen(page), "Overhead closed").toBe(false);
  });
});

test.describe("My location, denied, on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  // Not granted, headless Chrome answers a geolocation request with PERMISSION_DENIED (code 1), never a prompt; the
  // headed gpu lane may prompt instead, so this is sw only.
  test.skip(({ lane }) => lane === "gpu", "headed Chrome prompts for location rather than denying it");

  test("the Sheet says how to allow it, and no dot", async ({ app, page }) => {
    await opened(app, page);
    await page.locator("[data-my-location]").click();
    await expect.soft(page.locator("[data-location-denied]"), "denied, the Sheet says how to allow it").toHaveCount(1, { timeout: 20_000 });
    expect.soft(await page.locator("[data-here-dot]").count(), "denied, no dot is drawn").toBe(0);
  });
});

test.describe("My location, granted, on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, ...GRANTED });

  test("Back closes Overhead (one entry) and leaves the Sheet at Half, its own entry", async ({ app, page }) => {
    await opened(app, page);
    const before = (await depthOf(page))!;
    const tucked = (await page.locator("[data-sheet]").getAttribute("data-height")) === "tucked";
    await page.locator("[data-my-location]").click();
    await page.locator("[data-overhead='on']").waitFor({ timeout: 30_000 });
    await settled(page);
    const open = (await depthOf(page))!;
    await page.goBack({ waitUntil: "commit", timeout: 5_000 }).catch(() => {});
    await settled(page);
    const height = await page.locator("[data-sheet]").getAttribute("data-height");
    const after = await depthOf(page);
    expect(open === before + (tucked ? 2 : 1) && !(await overheadOpen(page)) && height === "half" && after === open - 1, `phone, Back closes Overhead and leaves the Sheet at Half: ${before}, ${open}, then ${after} at ${height}`).toBe(true);
  });
});

test.describe("My location with the geolocation stood in for", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("a rough fix, then the signal lost", async ({ app, page }) => {
    await opened(app, page, { fake: true });
    await tapFake(page);
    await page.evaluate(`window.__geo.fix(${HERE.latitude}, ${HERE.longitude}, 20000)`);
    await page.locator("[data-here-dot]").waitFor({ state: "attached", timeout: 30_000 });
    await expect.poll(() => page.locator("[data-overhead-list] [data-row] [data-distance]").count(), { message: "Overhead lists aircraft near the rough fix", timeout: 30_000 }).toBeGreaterThan(0);
    await steady(() => page.locator("[data-overhead-list] [data-row] [data-distance]").allInnerTexts(), "Overhead's list near the rough fix");
    const look = await page.locator("[data-here-dot]").getAttribute("data-look");
    const rows = await page.locator("[data-overhead-list] [data-row] [data-distance]").allInnerTexts();
    expect.soft(look === "rough" && (await page.locator("[data-rough-wide]").count()) === 1, `a rough fix draws the soft area, and says the list may be wrong: ${look}`).toBe(true);
    expect.soft(rows.length > 0 && rows.every((t) => t.startsWith("about")), `a rough fix's distances are about: ${JSON.stringify(rows.slice(0, 3))}`).toBe(true);
    await page.evaluate("window.__geo.fail(2)");
    await expect.soft(page.locator("[data-overhead='lost']"), "the signal lost, Overhead says so").toHaveCount(1, { timeout: 10_000 });
    expect.soft(await page.locator("[data-here-dot]").getAttribute("data-look"), "the last fix stays, greyed").toBe("lost");
  });

  test("an empty circle names the nearest known aircraft and offers a wider one", async ({ app, page }) => {
    await opened(app, page, { fake: true });
    await tapFake(page);
    // Out over the sea east of Savannah.
    await page.evaluate("window.__geo.fix(31.2, -79.2, 30)");
    // After the sky has been read: the nearest known aircraft named in it.
    await page.locator("[data-overhead-empty] [data-row]").waitFor({ timeout: 20_000 });
    const text = await page.locator("[data-overhead='on']").innerText();
    expect.soft(await page.locator("[data-overhead-list]").count(), "no list").toBe(0);
    expect.soft(text, "it names the nearest known aircraft").toContain("Nearest known");
    await expect.soft(page.locator("[data-widen]"), "it offers Widen to 25 miles").toContainText("25");
  });

  test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 } });
    test("failed before any fix, then Try again", async ({ app, page }) => {
      await opened(app, page, { fake: true });
      await tapFake(page);
      await page.evaluate("window.__geo.fail(2)");
      await expect.soft(page.locator("[data-location-failed]"), "failed, the Sheet says so").toHaveCount(1, { timeout: 10_000 });
      expect.soft(await page.locator("[data-here-dot]").count(), "failed, no dot").toBe(0);
      await page.getByRole("button", { name: "Try again" }).click();
      await waitForTruthy(page, "window.__geo.watching() > 0", 10_000);
      await page.evaluate(`window.__geo.fix(${HERE.latitude}, ${HERE.longitude}, 30)`);
      await expect.soft(page.locator("[data-overhead='on']"), "Try again asks again, and a fix shows Overhead").toHaveCount(1, { timeout: 15_000 });
    });
  });
});

// Phones at 320, 390 and 440 wide, in every Theme at 390: the button on screen, nothing wider than the page, the dot in the Theme's blue.
const RUNS: [[number, number], string][] = [[[320, 640], "light"], [[440, 956], "light"], ...Object.keys(BLUE).map((t): [[number, number], string] => [[390, 844], t])];
for (const [size, theme] of RUNS) {
  test.describe(`My location at ${size[0]}x${size[1]} ${theme}`, () => {
    test.use({ viewport: { width: size[0], height: size[1] }, ...GRANTED });
    test("the button on screen, 44px, above the Sheet at Half; the dot in the Theme's blue; nothing wider than the page", async ({ app, page }) => {
      await opened(app, page, { theme });
      const button = page.locator("[data-my-location]");
      const before = await button.boundingBox();
      expect.soft(before !== null && before.x >= 0 && before.x + before.width <= size[0] && before.y >= 0 && before.y + before.height <= size[1] && Math.round(before.width) === 44, `the button is on screen, 44px: ${JSON.stringify(before)}`).toBe(true);
      await button.click();
      await page.locator("[data-here-dot] .here-core").waitFor({ state: "attached", timeout: 30_000 });
      await expect.soft.poll(() => page.locator("[data-here-dot] .here-core").evaluate((el) => getComputedStyle(el).backgroundColor), { message: "the dot is the Theme's blue" }).toBe(BLUE[theme]);
      await settled(page);
      const after = await button.boundingBox();
      const sheet = await page.locator("[data-sheet]").boundingBox();
      expect.soft(after !== null && sheet !== null && after.y + after.height <= sheet.y + 1, `at Half the button stands above the Sheet: ${JSON.stringify({ after, sheet })}`).toBe(true);
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth), "nothing is wider than the page").toBeLessThanOrEqual(size[0]);
    });
  });
}
