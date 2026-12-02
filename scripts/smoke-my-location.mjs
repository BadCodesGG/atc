/**
 * Smoke checks for My location and Overhead, on the frozen fixture (its ATL region): with geolocation granted at a
 * fixture position near ATL, the button flies the map there and draws the dot; the Sheet lists the airborne aircraft
 * around it nearest first, more with a wider circle; a row picks its aircraft; the address stays frozen on the place
 * before, and neither it, a share link, storage nor any request holds the position. With location denied, the Sheet
 * says how to allow it. The button at 320, 390 and 440 wide in every Theme, and docked. Map tiles are stubbed.
 * scripts/smoke.mjs runs them with the rest; on their own, against a server already running:
 *
 *   SMOKE_URL=http://localhost:3166 node scripts/smoke-my-location.mjs
 */

import { launchChrome } from "./lib/chrome.mjs";
import { sleep } from "./lib/page.mjs";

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

async function opened(browser, base, size, { granted, theme = "light" }) {
  const context = await browser.newContext({
    viewport: { width: size[0], height: size[1] },
    ...(granted ? { geolocation: HERE, permissions: ["geolocation", "clipboard-read", "clipboard-write"] } : {}),
  });
  // Not granted, headless Chrome answers a geolocation request with PERMISSION_DENIED (code 1), never a prompt.
  const page = await context.newPage();
  const requests = [];
  page.on("request", (r) => requests.push(r.url()));
  await stubTiles(page);
  await page.goto(`${base}/?fixture=1${theme === "light" ? "" : `&theme=${theme}`}${VIEW}`);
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
