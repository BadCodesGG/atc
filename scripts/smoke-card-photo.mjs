/**
 * Smoke checks for what the card says the aircraft is (ticket criterion m), on the frozen fixture with
 * Planespotters' API answered by a stub: the photo at the top of the card, credited and linked as the
 * terms ask, one request per pick; the type on its own bold line under it; no photo, or one that will
 * not load, leaves no box; a photo that arrives late does not move the card's buttons; and a followed
 * flight's card shows the same, at a phone width and a desktop one. On their own, against a server
 * already running:
 *
 *   SMOKE_URL=http://localhost:3155 node scripts/smoke-card-photo.mjs
 */

import { launchChrome } from "./lib/chrome.mjs";
import { sleep } from "./lib/page.mjs";

/** AAL972 (hex adacfd), the fixture's routed aircraft in the air near Dallas-Fort Worth. */
const HEX = "adacfd";
const CALLSIGN = "AAL972";
const VIEW = "#map=7/32.3/-97.1";
const API = "https://api.planespotters.net/pub/photos/hex/";
const PIC = "https://t.plnspttrs.net/00000/stub_280.svg";
const LINK = "https://www.planespotters.net/photo/1/stub-aircraft?utm_source=api";
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="280"><rect width="420" height="280" fill="#789"/></svg>';
const PHOTO = { id: "1", thumbnail: { src: PIC, size: { width: 200, height: 133 } }, thumbnail_large: { src: PIC, size: { width: 420, height: 280 } }, link: LINK, photographer: "Test Photographer" };

/** The map's instance, found through the React fiber of <main> (as smoke-map-select.mjs does). */
const GLOBE = `(() => {
  const el = document.querySelector("main");
  const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
  for (let f = el[key]; f; f = f.return) {
    for (let h = f.memoizedState; h; h = h.next) {
      const c = h.memoizedState && h.memoizedState.current;
      if (c && c.map && typeof c.map.project === "function" && c.drawn) return c;
    }
  }
  return null;
})()`;

const where = (page) =>
  page.evaluate(`(() => { const g = ${GLOBE}; const f = g && g.drawn.find((x) => x.properties.id === "${HEX}"); if (!f) return null; const p = g.map.project(f.geometry.coordinates); return { x: p.x, y: p.y }; })()`);

async function aircraftAt(page) {
  const end = Date.now() + 60_000;
  while (Date.now() < end) {
    const at = await where(page);
    if (at) return at;
    await sleep(500);
  }
  return null;
}

/** A page whose photo API answers `photos`, and whose picture answers after `delay` ms (or fails with `broken`). */
async function opened(browser, url, size, { photos = [PHOTO], delay = 0, broken = false } = {}) {
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] } });
  const asked = [];
  page.on("request", (r) => {
    if (r.url().startsWith(API)) asked.push(r.url());
  });
  await page.route(`${API}*`, (route) => route.fulfill({ json: { photos }, headers: { "access-control-allow-origin": "*" } }));
  await page.route(PIC, async (route) => {
    if (delay) await sleep(delay);
    if (broken) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ body: SVG, contentType: "image/svg+xml", headers: { "access-control-allow-origin": "*" } });
  });
  await page.goto(url);
  await page.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
  return { page, asked };
}

async function pick(page) {
  const at = await aircraftAt(page);
  if (!at) return null;
  await page.mouse.click(at.x, at.y);
  const card = page.locator("section[aria-label^='Selected flight']").locator("visible=true");
  await card.waitFor({ timeout: 15_000 }).catch(() => {});
  return card;
}

export async function cardPhotoChecks({ browser, base, check }) {
  for (const size of [
    [390, 844],
    [1440, 900],
  ]) {
    const at = `${size[0]}x${size[1]}`;
    // A photo that arrives two seconds late: the card's buttons stay where they were.
    {
      const { page, asked } = await opened(browser, `${base}/?fixture=1&photos=1${VIEW}`, size, { delay: 2000 });
      const card = await pick(page);
      check(`card photo ${at}: a pick on the World map opens the card`, card !== null && (await card.count()) === 1);
      if (card) {
        await sleep(300);
        const follow = card.getByRole("button", { name: /Follow/ }).first();
        const before = await follow.boundingBox();
        await card.locator("[data-photo]").waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});
        const after = await follow.boundingBox();
        check(`card photo ${at}: the photo shows, credited and linked unchanged`, (await card.locator("[data-photo]").isVisible().catch(() => false)) && (await card.locator("figcaption").innerText().catch(() => "")).includes("Test Photographer") && (await card.locator("[data-photo] a").first().getAttribute("href")) === LINK);
        check(`card photo ${at}: no nofollow on the photo's link`, !((await card.locator("[data-photo] a").first().getAttribute("rel")) ?? "").includes("nofollow"));
        check(`card photo ${at}: a late photo does not move the Follow button`, before !== null && after !== null && before.x === after.x && before.y === after.y, JSON.stringify({ before, after }));
        const photoBox = await card.locator("[data-photo]").boundingBox();
        const typeLine = card.locator("[data-aircraft] p").first();
        const typeBox = await typeLine.boundingBox();
        check(`card photo ${at}: the photo is at the top, the type under it`, photoBox !== null && typeBox !== null && photoBox.y < typeBox.y);
        const weight = await typeLine.evaluate((el) => Number(getComputedStyle(el).fontWeight)).catch(() => 0);
        check(`card photo ${at}: the type is on its own bold line`, weight >= 600 && (await typeLine.innerText()).trim().length > 0, String(weight));
        check(`card photo ${at}: one request to the API for the pick`, asked.filter((u) => u.endsWith(HEX)).length === 1, String(asked.length));
      }
      await page.close();
    }
    // No photo, and a photo that will not load: no box and no gap above the type.
    for (const [label, options] of [
      ["no photo", { photos: [] }],
      ["a broken image", { broken: true }],
    ]) {
      const { page } = await opened(browser, `${base}/?fixture=1&photos=1${VIEW}`, size, options);
      const card = await pick(page);
      if (card) {
        await sleep(1500);
        const box = await card.locator("[data-photo]").boundingBox().catch(() => null);
        check(`card photo ${at}: ${label} leaves no box`, box === null);
        const first = await card.locator("[data-aircraft]").evaluate((el) => el.parentElement.firstElementChild === el || getComputedStyle(el.previousElementSibling).display === "none").catch(() => false);
        check(`card photo ${at}: ${label} leaves the type first in the card`, first);
      } else check(`card photo ${at}: ${label} pick`, false);
      await page.close();
    }
  }

  // A followed flight: the card shows its photo and type at a phone width.
  {
    const { page } = await opened(browser, `${base}/?fixture=1&photos=1&flight=${CALLSIGN}${VIEW}`, [390, 844]);
    const card = page.locator("section[aria-label^='Followed flight'], section[aria-label^='Selected flight']").locator("visible=true").first();
    await card.waitFor({ timeout: 30_000 }).catch(() => {});
    await card.locator("[data-photo]").waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});
    check("card photo: a followed flight's card shows the photo at a phone width", await card.locator("[data-photo]").isVisible().catch(() => false));
    check("card photo: a followed flight's card names the aircraft", (await card.locator("[data-aircraft] p").first().innerText().catch(() => "")).trim().length > 0);
    await page.close();
  }
}

// On its own: against a server already running.
if (process.argv[1] && process.argv[1].endsWith("smoke-card-photo.mjs")) {
  const results = [];
  let failures = 0;
  const check = (name, ok, detail = "") => {
    results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
    console.log(results.at(-1));
    if (!ok) failures++;
  };
  const browser = await launchChrome({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  try {
    await cardPhotoChecks({ browser, base: process.env.SMOKE_URL ?? "http://localhost:3155", check });
  } catch (error) {
    check("card photo run completed", false, String(error));
  } finally {
    await browser.close();
  }
  console.log(`\n${results.length - failures}/${results.length} checks passed`);
  process.exit(failures ? 1 : 0);
}
