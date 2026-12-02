/**
 * Smoke checks for My location and Overhead, on the frozen fixture (its ATL region): with geolocation granted at a
 * fixture position near ATL, the button flies the map there, draws the dot, and the Sheet lists the aircraft around
 * it nearest first, wider with a wider radius; the address and a share link never hold the position; with it
 * denied, the Sheet says how to allow it. Map tiles are stubbed. scripts/smoke.mjs runs them with the rest; on
 * their own, against a server already running:
 *
 *   SMOKE_URL=http://localhost:3166 node scripts/smoke-my-location.mjs
 */

import { launchChrome } from "./lib/chrome.mjs";
import { sleep } from "./lib/page.mjs";

/** A fixture position near ATL, just north of the field. */
const HERE = { latitude: 33.6807, longitude: -84.4277, accuracy: 30 };
const VIEW = "#map=6/33.6/-84.4";
const SIZES = [
  [320, 640],
  [390, 844],
  [440, 956],
  [1440, 900],
];

/** Tiles answered empty, so a run needs no network for them. */
async function stubTiles(page) {
  await page.route(/\.(pbf|mvt|png|jpg|jpeg|webp)(\?.*)?$/, (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return route.fallback();
    return route.fulfill({ status: 204, body: "" });
  });
}

async function opened(browser, base, size, granted) {
  const context = await browser.newContext({
    viewport: { width: size[0], height: size[1] },
    ...(granted ? { geolocation: HERE, permissions: ["geolocation", "clipboard-read", "clipboard-write"] } : { permissions: [] }),
  });
  const page = await context.newPage();
  await stubTiles(page);
  await page.goto(`${base}/?fixture=1${VIEW}`);
  await page.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
  return { page, context };
}

/** The distances the list shows, in its order. */
const distances = (page) =>
  page.$$eval("[data-overhead-list] [data-row]", (rows) => rows.map((r) => parseFloat(r.querySelector(".tabular-nums span")?.textContent ?? "NaN")));

export async function myLocationChecks({ browser, base, check }) {
  const hasPosition = (text) => text.includes(HERE.latitude.toFixed(3)) || text.includes(HERE.longitude.toFixed(3)) || text.includes("33.68") || text.includes("-84.42");

  // Granted: the button, the dot, the list in order, the radius change, the address and share link.
  {
    const { page, context } = await opened(browser, base, [1440, 900], true);
    const button = page.locator("[data-my-location]");
    const box = await button.boundingBox();
    check("my location: the button shows, 44px", box !== null && Math.round(box.width) === 44 && Math.round(box.height) === 44, JSON.stringify(box));
    await button.click();
    await page.locator("[data-here-dot]").waitFor({ state: "attached", timeout: 30_000 }).catch(() => {});
    check("my location: the map draws the dot", (await page.locator("[data-here-dot]").count()) === 1);
    await page.locator("[data-overhead='on']").waitFor({ timeout: 15_000 }).catch(() => {});
    check("my location: the Sheet shows Overhead", (await page.locator("[data-overhead='on']").count()) === 1);
    await sleep(5000);
    const at10 = await distances(page);
    check("my location: Overhead lists aircraft within 10 mi, nearest first", at10.every((d, i) => i === 0 || d >= at10[i - 1]) && at10.every((d) => d <= 10), JSON.stringify(at10));
    await page.locator("[data-radius='50']").click();
    await sleep(500);
    const at50 = await distances(page);
    check("my location: a 50 mi radius lists more, still nearest first", at50.length > at10.length && at50.every((d, i) => i === 0 || d >= at50[i - 1]), `${at10.length} then ${at50.length}`);
    await sleep(2500);
    const address = await page.evaluate(() => window.location.href);
    check("my location: the address never holds the position", !hasPosition(address), address);
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
    check("my location: storage never holds the position", !hasPosition(stored));
    await page.getByRole("button", { name: "Share this view" }).click();
    const share = page.locator("section[aria-label='Share this view']");
    const link = await share.getByLabel("Link to this view").inputValue({ timeout: 10_000 }).catch(() => null);
    await page.keyboard.press("Escape");
    check("my location: a share link never holds the position", link !== null && !hasPosition(link), String(link));
    if (at50.length) {
      await page.locator("[data-overhead-list] [data-row]").first().click();
      await page.locator("section[aria-label^='Selected flight']").waitFor({ timeout: 15_000 }).catch(() => {});
      check("my location: a row picks that aircraft", (await page.locator("section[aria-label^='Selected flight']").count()) === 1);
    }
    await context.close();
  }

  // Denied: says how to allow it.
  {
    const { page, context } = await opened(browser, base, [390, 844], false);
    await page.locator("[data-my-location]").click();
    await page.locator("[data-location-denied]").waitFor({ timeout: 15_000 }).catch(() => {});
    check("my location: denied, the Sheet says how to allow it", (await page.locator("[data-location-denied]").count()) === 1);
    await context.close();
  }

  // Every phone width: the button shows and stays on screen.
  for (const size of SIZES) {
    const { page, context } = await opened(browser, base, size, true);
    const box = await page.locator("[data-my-location]").boundingBox();
    check(`my location: ${size[0]}x${size[1]}: the button is on screen`, box !== null && box.x >= 0 && box.x + box.width <= size[0] && box.y >= 0 && box.y + box.height <= size[1], JSON.stringify(box));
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
