/**
 * Smoke checks for My location and Overhead, on the frozen fixture (its ATL region): with geolocation granted at a
 * fixture position near ATL, the button flies the map there and draws the dot; the Sheet lists the airborne aircraft
 * around it nearest first, more with a wider circle; a row picks its aircraft; the address stays frozen on the place
 * before, and neither it, a share link, storage nor any request holds the position. With location denied, the Sheet
 * says how to allow it. The button at 320, 390 and 440 wide in every Theme, and docked. Back and Escape close Overhead,
 * one entry; a flight followed in a Diorama or in an En-route 3D camera comes back with "Back to" it. With the browser's
 * geolocation stood in for (fakeGeolocation): a rough fix, a failed one and Try again, an empty circle, a lost signal,
 * "Filters hide N" with Show all, and the cut to the reader under reduced motion. Map tiles are stubbed.
 * scripts/smoke.mjs runs them with the rest; on their own, against a server already running:
 *
 *   SMOKE_URL=http://localhost:3166 node scripts/smoke-my-location.mjs
 */

import { launchChrome } from "./lib/chrome.mjs";
import { CALLSIGN, flatTerrain, HEX, STATE } from "./lib/en-route.mjs";
import { GLOBE, selectOnMap, sleep, waitForTruthy } from "./lib/page.mjs";

/** A fixture position near ATL, just north of the field. */
const HERE = { latitude: 33.6807, longitude: -84.4277, accuracy: 30 };
/** The place the page opens on, which the address keeps from the tap on. */
const VIEW = "#map=6/33.6/-84.4";
const MILE_M = 1609.344;
/** The position's digits as anything written could carry them. */
const DIGITS = ["33.6807", "33.681", "33.68", "-84.4277", "-84.428", "-84.42"];
const leaks = (text) => {
  let t = text;
  try {
    t = decodeURIComponent(text);
  } catch {}
  return DIGITS.filter((d) => t.includes(d));
};
const THEMES = {
  light: "rgb(26, 115, 232)",
  dark: "rgb(76, 155, 255)",
  satellite: "rgb(61, 139, 255)",
};

/** Tiles answered empty, so a run needs no network for them. */
async function stubTiles(page) {
  await page.route(/\.(pbf|mvt|png|jpg|jpeg|webp)(\?.*)?$/, (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return route.fallback();
    return route.fulfill({ status: 204, body: "" });
  });
}

/**
 * The browser's geolocation stood in for, driven from the smoke: window.__geo.fix(lat, lon, accuracy) answers every
 * watch with a position, window.__geo.fail(code) with an error (1 denied, 2 unavailable, 3 timed out).
 */
function fakeGeolocation() {
  const watchers = new Map();
  let next = 1;
  const position = (latitude, longitude, accuracy) => ({ coords: { latitude, longitude, accuracy, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: Date.now() });
  const error = (code) => ({ code, message: "smoke", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
  const geo = {
    watchPosition: (ok, no) => (watchers.set(next, { ok, no }), next++),
    clearWatch: (id) => void watchers.delete(id),
    getCurrentPosition: (_ok, no) => no?.(error(2)),
  };
  Object.defineProperty(Navigator.prototype, "geolocation", { get: () => geo, configurable: true });
  window.__geo = {
    watching: () => watchers.size,
    fix: (lat, lon, accuracy) => [...watchers.values()].forEach((w) => w.ok(position(lat, lon, accuracy))),
    fail: (code) => [...watchers.values()].forEach((w) => w.no?.(error(code))),
  };
}
/** Taps My location and waits for the stand-in to be watched. */
async function tapFake(page) {
  await page.locator("[data-my-location]").click();
  await waitForTruthy(page, "window.__geo.watching() > 0", 10_000);
}

async function opened(browser, base, size, { granted, theme = "light", fake = false, query = "", reduced = false }) {
  const context = await browser.newContext({
    viewport: { width: size[0], height: size[1] },
    ...(reduced ? { reducedMotion: "reduce" } : {}),
    ...(granted ? { geolocation: HERE, permissions: ["geolocation", "clipboard-read", "clipboard-write"] } : {}),
  });
  if (fake) await context.addInitScript(fakeGeolocation);
  // Not granted, headless Chrome answers a geolocation request with PERMISSION_DENIED (code 1), never a prompt.
  const page = await context.newPage();
  const requests = [];
  page.on("request", (r) => requests.push(r.url()));
  await stubTiles(page);
  await page.goto(`${base}/?fixture=1${theme === "light" ? "" : `&theme=${theme}`}${query}${VIEW}`);
  await page.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
  return { page, context, requests };
}

/** The distances the list shows, metres, in its order. */
const distances = (page) => page.$$eval("[data-overhead-list] [data-row] [data-distance]", (els) => els.map((e) => Number(e.getAttribute("data-distance"))));
const sorted = (xs) => xs.every((d, i) => i === 0 || d >= xs[i - 1]);

export async function myLocationChecks({ browser, base, check }) {
  // Granted, docked: the button, the dot, the list in order, the radius change, a pick, and nothing written holds the position.
  {
    const { page, context, requests } = await opened(browser, base, [1440, 900], { granted: true });
    const button = page.locator("[data-my-location]");
    await sleep(3000);
    const placeBefore = await page.evaluate(() => window.location.hash);
    const box = await button.boundingBox();
    check("my location: the button shows, 44px", box !== null && Math.round(box.width) === 44 && Math.round(box.height) === 44, JSON.stringify(box));
    await button.click();
    await page.locator("[data-here-dot]").waitFor({ state: "attached", timeout: 30_000 }).catch(() => {});
    check("my location: the map draws the dot", (await page.locator("[data-here-dot]").count()) === 1);
    await page.locator("[data-overhead='on']").waitFor({ timeout: 15_000 }).catch(() => {});
    check("my location: the Sheet shows Overhead", (await page.locator("[data-overhead='on']").count()) === 1);
    await sleep(5000);
    const at10 = await distances(page);
    check("my location: Overhead lists aircraft within 10 mi, nearest first", at10.length > 0 && sorted(at10) && at10.every((d) => d <= 10 * MILE_M), JSON.stringify(at10.map((d) => Math.round(d))));
    await page.locator("select[aria-label='Within']").selectOption("50");
    await sleep(500);
    const at50 = await distances(page);
    check("my location: a 50 mi circle lists more, still nearest first", at50.length > at10.length && sorted(at50) && at50.every((d) => d <= 50 * MILE_M), `${at10.length} then ${at50.length}`);
    await sleep(2500);
    const address = await page.evaluate(() => window.location.href);
    check("my location: the address stays on the place before the tap", new URL(address).hash === placeBefore && leaks(address).length === 0, `${placeBefore} then ${address}`);
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + document.cookie);
    check("my location: storage never holds the position", leaks(stored).length === 0, leaks(stored).join(","));
    await page.getByRole("button", { name: "Share this view" }).click();
    const share = page.locator("section[aria-label='Share this view']");
    const link = await share.getByLabel("Link to this view").inputValue({ timeout: 10_000 }).catch(() => null);
    const note = await share.locator("[data-share-location]").innerText({ timeout: 5_000 }).catch(() => "");
    await page.keyboard.press("Escape");
    check("my location: a share link never holds the position, and the panel says so", link !== null && leaks(link).length === 0 && note.includes("not in the link"), `${link} | ${note}`);
    const first = page.locator("[data-overhead-list] [data-row]").first();
    const id = await first.getAttribute("data-row").catch(() => null);
    await first.click().catch(() => {});
    const card = page.locator("section[aria-label^='Selected flight']");
    await card.waitFor({ timeout: 15_000 }).catch(() => {});
    check("my location: a row picks that aircraft, its card opens", id !== null && (await card.count()) === 1);
    const sent = requests.filter((u) => leaks(u).length);
    const cells = requests.filter((u) => u.includes("/api/region")).map((u) => new URL(u).searchParams);
    check("my location: no request holds the position", sent.length === 0, sent.slice(0, 3).join(" "));
    check("my location: the feed is asked for cell centres only", cells.every((q) => Number(q.get("lat")) % 4 === 0 && Number(q.get("lon")) % 4 === 0), `${cells.length} region reads`);
    await context.close();
  }

  // Denied: says how to allow it, and the map has not moved.
  {
    const { page, context } = await opened(browser, base, [390, 844], { granted: false });
    await page.locator("[data-my-location]").click();
    await page.locator("[data-location-denied]").waitFor({ timeout: 20_000 }).catch(() => {});
    check("my location: denied, the Sheet says how to allow it", (await page.locator("[data-location-denied]").count()) === 1);
    check("my location: denied, no dot is drawn", (await page.locator("[data-here-dot]").count()) === 0);
    await context.close();
  }

  const overheadOpen = (page) => page.locator("[data-overhead]").count().then((n) => n > 0);
  const depth = (page) => page.evaluate("history.state?.atcLayers ?? 0").catch(() => null);

  // Back and Escape close Overhead, which is one entry: docked, where the Sheet has no height of its own, and on a phone, where Overhead raised it to Half.
  {
    const { page, context } = await opened(browser, base, [1440, 900], { granted: true });
    await sleep(3000);
    const before = await depth(page);
    await page.locator("[data-my-location]").click();
    await page.locator("[data-overhead='on']").waitFor({ timeout: 30_000 }).catch(() => {});
    await sleep(1500);
    const open = await depth(page);
    check("my location: docked, Overhead is one history entry", (await overheadOpen(page)) && open === before + 1, `${before} then ${open}`);
    await page.keyboard.press("Escape");
    await sleep(1000);
    check("my location: Escape closes Overhead, its entry gone", !(await overheadOpen(page)) && (await depth(page)) === before && (await page.locator("[data-here-dot]").count()) === 0, String(await depth(page)));
    await page.locator("[data-my-location]").click();
    await page.locator("[data-overhead='on']").waitFor({ timeout: 30_000 }).catch(() => {});
    await sleep(1500);
    await page.goBack({ waitUntil: "commit", timeout: 5_000 }).catch(() => {});
    await sleep(1000);
    check("my location: Back closes Overhead and stays on the site", page.url().startsWith(base) && !(await overheadOpen(page)) && (await depth(page)) === before, page.url());
    await context.close();
  }
  {
    const { page, context } = await opened(browser, base, [390, 844], { granted: true });
    await sleep(3000);
    const before = await depth(page);
    const tucked = (await page.locator("[data-sheet]").getAttribute("data-height")) === "tucked";
    await page.locator("[data-my-location]").click();
    await page.locator("[data-overhead='on']").waitFor({ timeout: 30_000 }).catch(() => {});
    await sleep(1500);
    const open = await depth(page);
    await page.goBack({ waitUntil: "commit", timeout: 5_000 }).catch(() => {});
    await sleep(1000);
    const height = await page.locator("[data-sheet]").getAttribute("data-height");
    check("my location: phone, Back closes Overhead (one entry) and leaves the Sheet at Half, its own entry", open === before + (tucked ? 2 : 1) && !(await overheadOpen(page)) && height === "half" && (await depth(page)) === open - 1, `${before}, ${open}, then ${await depth(page)} at ${height}`);
    await context.close();
  }

  // With the stand-in: a rough fix, then the signal lost.
  {
    const { page, context } = await opened(browser, base, [1440, 900], { fake: true });
    await sleep(2000);
    await tapFake(page);
    await page.evaluate(`window.__geo.fix(${HERE.latitude}, ${HERE.longitude}, 20000)`);
    await page.locator("[data-here-dot]").waitFor({ state: "attached", timeout: 30_000 }).catch(() => {});
    await sleep(5000);
    const look = await page.locator("[data-here-dot]").getAttribute("data-look").catch(() => null);
    const rows = await page.locator("[data-overhead-list] [data-row] [data-distance]").allInnerTexts();
    check("my location: a rough fix draws the soft area, and says the list may be wrong", look === "rough" && (await page.locator("[data-rough-wide]").count()) === 1, String(look));
    check("my location: a rough fix's distances are about", rows.length > 0 && rows.every((t) => t.startsWith("about")), JSON.stringify(rows.slice(0, 3)));
    await page.evaluate("window.__geo.fail(2)");
    await page.locator("[data-overhead='lost']").waitFor({ timeout: 10_000 }).catch(() => {});
    const lost = await page.locator("[data-here-dot]").getAttribute("data-look").catch(() => null);
    check("my location: the signal lost, the last fix stays, greyed, and Overhead says so", (await page.locator("[data-overhead='lost']").count()) === 1 && lost === "lost", String(lost));
    await context.close();
  }

  // Failed before any fix, then Try again.
  {
    const { page, context } = await opened(browser, base, [390, 844], { fake: true });
    await sleep(2000);
    await tapFake(page);
    await page.evaluate("window.__geo.fail(2)");
    await page.locator("[data-location-failed]").waitFor({ timeout: 10_000 }).catch(() => {});
    check("my location: failed, the Sheet says so, and no dot", (await page.locator("[data-location-failed]").count()) === 1 && (await page.locator("[data-here-dot]").count()) === 0);
    await page.getByRole("button", { name: "Try again" }).click();
    await waitForTruthy(page, "window.__geo.watching() > 0", 10_000).catch(() => {});
    await page.evaluate(`window.__geo.fix(${HERE.latitude}, ${HERE.longitude}, 30)`);
    await page.locator("[data-overhead='on']").waitFor({ timeout: 15_000 }).catch(() => {});
    check("my location: Try again asks again, and a fix shows Overhead", (await page.locator("[data-overhead='on']").count()) === 1);
    await context.close();
  }

  // An empty circle, out over the sea east of Savannah: it says so, and offers a wider one.
  {
    const { page, context } = await opened(browser, base, [1440, 900], { fake: true });
    await sleep(2000);
    await tapFake(page);
    await page.evaluate("window.__geo.fix(31.2, -79.2, 30)");
    // After the sky has been read: the nearest known aircraft named in it.
    await page.locator("[data-overhead-empty] [data-row]").waitFor({ timeout: 20_000 }).catch(() => {});
    const text = await page.locator("[data-overhead='on']").innerText().catch(() => "");
    check("my location: an empty circle names the nearest known aircraft and offers Widen to 25 miles", (await page.locator("[data-overhead-list]").count()) === 0 && text.includes("Nearest known") && (await page.locator("[data-widen]").innerText().catch(() => "")).includes("25"), text.replace(/\s+/g, " ").slice(0, 160));
    await context.close();
  }

  // Filters: "Filters hide N aircraft", and Show all lists them.
  {
    const { page, context } = await opened(browser, base, [1440, 900], { granted: true, query: "&mil=1" });
    await sleep(2000);
    await page.locator("[data-my-location]").click();
    await page.locator("[data-filters-hide]").waitFor({ timeout: 30_000 }).catch(() => {});
    const said = await page.locator("[data-filters-hide]").innerText().catch(() => "");
    check("my location: the filters hide aircraft, and Overhead says how many", /Filters hide [1-9]\d* aircraft/.test(said), said);
    await page.getByRole("button", { name: "Show all" }).click().catch(() => {});
    await sleep(3000);
    check("my location: Show all lists them", (await page.locator("[data-filters-hide]").count()) === 0 && (await page.locator("[data-overhead-list] [data-row]").count()) > 0);
    await context.close();
  }

  // Reduced motion: the map cuts to the reader, with no zoom between.
  {
    const { page, context } = await opened(browser, base, [1440, 900], { granted: true, reduced: true });
    await sleep(3000);
    await page.evaluate(`(() => { const m = ${GLOBE}.map; window.__zooms = []; m.on("move", () => window.__zooms.push(m.getZoom())); })()`);
    await page.locator("[data-my-location]").click();
    await page.locator("[data-here-dot]").waitFor({ state: "attached", timeout: 30_000 }).catch(() => {});
    await sleep(2000);
    const zooms = (await page.evaluate("window.__zooms").catch(() => null)) ?? [];
    const between = zooms.filter((z) => z > 6.05 && z < 8.95);
    check("my location: reduced motion, the map cuts to the reader with no zoom between", zooms.length > 0 && between.length === 0 && Math.abs(Math.max(...zooms) - 9) < 0.05, JSON.stringify(zooms.slice(0, 6).map((z) => z.toFixed(2))));
    await context.close();
  }

  // A flight followed in the Diorama: My location sets it aside, and "Back to" it lands again, still followed.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, geolocation: HERE, permissions: ["geolocation"] });
    const page = await context.newPage();
    await stubTiles(page);
    await page.goto(`${base}/?fixture=1`);
    const card = "section[aria-label^='Selected flight']";
    try {
      await page.locator("#movements-rows button").first().waitFor({ timeout: 60_000 });
      await sleep(2500);
      await page.locator("#movements-rows button").first().click();
      await page.locator(card).getByRole("button", { name: "Follow this flight" }).click({ timeout: 15_000 });
    } catch (error) {
      check("my location: a Diorama follow to start from", false, String(error).slice(0, 200));
    }
    const followed = () => page.locator(`${card} [data-follow='on']`).count().then((n) => n > 0);
    await waitForTruthy(page, `!!document.querySelector("${card} [data-follow='on']")`, 15_000).catch(() => {});
    const name = (await page.locator(`${card} h2`).first().innerText().catch(() => "")).trim();
    const was = await followed();
    await page.locator("[data-my-location]").click();
    await page.locator("main[data-on-map]").waitFor({ timeout: 30_000 }).catch(() => {});
    const backButton = page.locator("[data-back-from-here]");
    await backButton.waitFor({ timeout: 30_000 }).catch(() => {});
    const label = await backButton.innerText().catch(() => "");
    check("my location: in a Diorama follow, the map goes out over the reader with Back to the flight", was && (await page.locator("main[data-on-map]").count()) === 1 && label.startsWith("Back to ") && !/Back to [A-Z]{3}$/.test(label), `${name} | ${label}`);
    await backButton.click().catch(() => {});
    await page.locator("main:not([data-on-map])").waitFor({ timeout: 45_000 }).catch(() => {});
    await waitForTruthy(page, `!!document.querySelector("${card} [data-follow='on']")`, 30_000).catch(() => {});
    check("my location: Back to the flight lands in its Diorama, still following it", (await page.locator("main[data-on-map]").count()) === 0 && (await followed()) && !(await overheadOpen(page)), `${name}: ${await page.locator(`${card} h2`).first().innerText().catch(() => "no card")}`);
    await context.close();
  }

  // A flight followed on the map in an En-route 3D camera: set aside flat over the reader, and Back to it gives the same camera.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, geolocation: HERE, permissions: ["geolocation"] });
    const page = await context.newPage();
    await stubTiles(page);
    await flatTerrain(page);
    const t0 = Date.now() / 1000;
    await page.route(`**/api/hex/${HEX}`, (r) => {
      const now = Date.now() / 1000;
      return r.fulfill({ json: { hex: HEX, time: now, aircraft: { id: HEX, callsign: CALLSIGN, typeCode: "A320", military: false, latitude: 33.7, longitude: -85.4 - (now - t0) * 0.0021, altitudeFt: 11000, onGround: false, groundSpeedKt: 420, trackDeg: 270, verticalRateFpm: 800 } } });
    });
    await page.route(`**/api/flight/${CALLSIGN}`, (r) => r.fulfill({ json: { callsign: CALLSIGN, route: null } }));
    await page.goto(`${base}/?fixture=1&fps=hold#map=7/33.6/-84.4`);
    await page.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
    let ready = true;
    try {
      await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
      await page.getByRole("button", { name: "Follow this flight" }).locator("visible=true").first().click();
      const group = page.getByRole("group", { name: "En-route camera" });
      await group.waitFor({ timeout: 30_000 });
      await group.getByRole("button", { name: "Chase", exact: true }).click();
      await waitForTruthy(page, `(() => { const s = ${STATE}; return s && s.camera === "chase"; })()`, 15_000);
    } catch (error) {
      ready = false;
      check("my location: an En-route follow in Chase to start from", false, String(error).slice(0, 200));
    }
    if (ready) {
      await page.locator("[data-my-location]").click();
      await page.locator("[data-here-dot]").waitFor({ state: "attached", timeout: 30_000 }).catch(() => {});
      await sleep(3000);
      const aside = await page.evaluate(STATE).catch(() => null);
      const label = await page.locator("[data-back-from-here]").innerText().catch(() => "");
      check("my location: an En-route 3D camera gives way to the flat map over the reader, with Back to the flight", aside?.camera === "map" && label === `Back to ${CALLSIGN}`, JSON.stringify({ camera: aside?.camera, label }));
      await page.locator("[data-back-from-here]").click().catch(() => {});
      const again = await waitForTruthy(page, `(() => { const s = ${STATE}; return s && s.camera === "chase"; })()`, 15_000).then(() => true, () => false);
      check("my location: Back to the flight gives its Chase camera back, the journey still on", again && (await page.locator("section[aria-label^='Followed flight']").count()) > 0 && !(await overheadOpen(page)));
    }
    await context.close();
  }

  // Phones at 320, 390 and 440 wide, in every Theme at 390: the button on screen, nothing wider than the page, the dot in the Theme's blue.
  const runs = [
    [[320, 640], "light"],
    [[440, 956], "light"],
    ...Object.keys(THEMES).map((t) => [[390, 844], t]),
  ];
  for (const [size, theme] of runs) {
    const label = `${size[0]}x${size[1]} ${theme}`;
    const { page, context } = await opened(browser, base, size, { granted: true, theme });
    const button = page.locator("[data-my-location]");
    const before = await button.boundingBox();
    check(`my location: ${label}: the button is on screen, 44px`, before !== null && before.x >= 0 && before.x + before.width <= size[0] && before.y >= 0 && before.y + before.height <= size[1] && Math.round(before.width) === 44, JSON.stringify(before));
    await button.click();
    await page.locator("[data-here-dot] .here-core").waitFor({ state: "attached", timeout: 30_000 }).catch(() => {});
    await sleep(1500);
    const fill = await page.locator("[data-here-dot] .here-core").evaluate((el) => getComputedStyle(el).backgroundColor).catch(() => null);
    check(`my location: ${label}: the dot is the Theme's blue`, fill === THEMES[theme], String(fill));
    const after = await button.boundingBox();
    const sheet = await page.locator("[data-sheet]").boundingBox();
    check(`my location: ${label}: at Half the button stands above the Sheet`, after !== null && sheet !== null && after.y + after.height <= sheet.y + 1, JSON.stringify({ after, sheet }));
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    check(`my location: ${label}: nothing is wider than the page`, wide <= size[0], String(wide));
    await context.close();
  }
}

// On its own: against a server already running.
if (process.argv[1] && process.argv[1].endsWith("smoke-my-location.mjs")) {
  const results = [];
  let failures = 0;
  const check = (name, ok, detail = "") => {
    results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
    console.log(results.at(-1));
    if (!ok) failures++;
  };
  const browser = await launchChrome({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  try {
    await myLocationChecks({ browser, base: process.env.SMOKE_URL ?? "http://localhost:3166", check });
  } catch (error) {
    check("my location run completed", false, String(error));
  } finally {
    await browser.close();
  }
  console.log(`\n${results.length - failures}/${results.length} checks passed`);
  process.exit(failures ? 1 : 0);
}
