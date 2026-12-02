/**
 * Smoke checks for what the card says the aircraft is (ticket criterion m), on the frozen fixture with
 * our photo route (/api/photo/<hex>, which reads Planespotters' API on the server) answered by a stub: the photo at the top of the card, credited and linked as the
 * terms ask, one request per pick; the type on its own bold line under it, and in the title row at
 * Tucked; no photo, or one that will not load, leaves no box; a photo that arrives late moves none of the
 * card's controls; and a followed flight's card does the same. At a phone width and a desktop one. On
 * their own, against a server already running:
 *
 *   SMOKE_URL=http://localhost:3155 node scripts/smoke-card-photo.mjs
 */

import { launchChrome } from "./lib/chrome.mjs";
import { CALLSIGN as EN_ROUTE_CALLSIGN, HEX as EN_ROUTE_HEX, flatTerrain } from "./lib/en-route.mjs";
import { selectOnMap, sleep } from "./lib/page.mjs";
import { atRest, CAMERAS, heightOf, sheetTo } from "./lib/sheet.mjs";

/** AAL972 (hex adacfd), the fixture's routed aircraft in the air near Dallas-Fort Worth. */
const HEX = "adacfd";
const CALLSIGN = "AAL972";
const VIEW = "#map=7/32.3/-97.1";
const SIZES = [
  [390, 844],
  [1440, 900],
];
/** Our photo route: the page asks it, never Planespotters' API (which the CSP no longer lets the browser reach). */
const API = "/api/photo/";
const PIC = "https://t.plnspttrs.net/00000/stub_280.svg";
const LINK = "https://www.planespotters.net/photo/1/stub-aircraft?utm_source=api";
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="280"><rect width="420" height="280" fill="#789"/></svg>';
const PHOTO = { id: "1", thumbnail: { src: PIC, size: { width: 200, height: 133 } }, thumbnail_large: { src: PIC, size: { width: 420, height: 280 } }, link: LINK, photographer: "Test Photographer" };
/** How late the picture comes, ms: well after the card has opened and settled. */
const LATE_MS = 2500;
const SELECTED = "section[aria-label^='Selected flight']";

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
async function opened(browser, url, size, { photos = [PHOTO], delay = 0, broken = false, setup = async () => {}, ready = "main[data-on-map]" } = {}) {
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] } });
  const asked = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith(API)) asked.push(r.url());
  });
  await setup(page);
  // The route's answer: the first photo's five fields, or none.
  const first = photos[0];
  const photo = first ? { src: first.thumbnail_large.src, width: first.thumbnail_large.size.width, height: first.thumbnail_large.size.height, link: first.link, photographer: first.photographer } : null;
  await page.route(`**${API}*`, (route) => route.fulfill({ json: { photo } }));
  await page.route(PIC, async (route) => {
    if (delay) await sleep(delay);
    if (broken) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ body: SVG, contentType: "image/svg+xml", headers: { "access-control-allow-origin": "*" } });
  });
  await page.goto(url);
  await page.locator(ready).first().waitFor({ state: "attached", timeout: 60_000 });
  return { page, asked };
}

async function pick(page) {
  const at = await aircraftAt(page);
  if (!at) return null;
  await page.mouse.click(at.x, at.y);
  const card = page.locator(SELECTED).locator("visible=true");
  await card.waitFor({ timeout: 15_000 }).catch(() => {});
  return card;
}

/**
 * Every button's and link's box in the card, outside the photo, in order (by position only: a row's text changes as
 * its flight moves), down to the card's live part: the route or a journey's panel, whose figures change by the second,
 * and the airport's traffic rows under a followed flight, which come and go. The photo is above all of it, so a photo
 * that moved anything would move the controls counted here (the title row's, the En-route switch).
 */
const controlsOf = (card) =>
  card.evaluate((el) => {
    const live = el.querySelector("[data-sheet-content] > [data-route], [data-sheet-content] > [data-journey]");
    const listed = (b) => live !== null && (live.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    return [...el.querySelectorAll("button, [role='radio'], a")]
      .filter((b) => !b.closest("[data-photo]") && !listed(b) && b.getClientRects().length)
      .map((b, i) => {
        const r = b.getBoundingClientRect();
        return `${i}@${Math.round(r.x)},${Math.round(r.y)}`;
      })
      .join(" ");
  });

/** The photo shows late without moving a control, credited and linked as given, on top of the type's bold line. */
async function photoChecks(page, card, label, { asked, late = true }) {
  // Measured once the Sheet stands still, and while the photo is still on its way (it comes LATE_MS after the pick).
  await atRest(page).catch(() => {});
  // A followed flight's card may have its photo from the page's cache already, so only a first pick proves "late".
  if (late) check(`${label}: the controls are measured before the photo shows`, !(await card.locator("[data-photo]").isVisible().catch(() => false)));
  const before = await controlsOf(card);
  const sheetTop = (await page.locator("[data-sheet]").boundingBox())?.y;
  await card.locator("[data-photo]").waitFor({ state: "visible", timeout: LATE_MS + 15_000 }).catch(() => {});
  await sleep(300);
  const after = await controlsOf(card);
  check(`${label}: the photo shows, credited, the picture and its credit linked to the photo's page as given`, (await card.locator("[data-photo]").isVisible().catch(() => false)) && (await card.locator("figcaption").innerText().catch(() => "")).includes("Test Photographer") && (await card.locator("[data-photo] a").evaluateAll((as) => as.length === 2 && as.every((a) => a.getAttribute("href") === "https://www.planespotters.net/photo/1/stub-aircraft?utm_source=api" && !(a.getAttribute("rel") ?? "").includes("nofollow"))).catch(() => false)) && (await card.locator("[data-photo] img").getAttribute("src").catch(() => "")) === PIC);
  check(`${label}: a photo arriving late moves none of the card's controls, nor the Sheet`, before.length > 0 && before === after && sheetTop === (await page.locator("[data-sheet]").boundingBox())?.y, before === after ? before : `${before} | ${after}`);
  const photoBox = await card.locator("[data-photo]").boundingBox();
  const typeLine = card.locator("[data-aircraft] p").first();
  const typeBox = await typeLine.boundingBox();
  check(`${label}: the photo is at the top of the card, the type under it`, photoBox !== null && typeBox !== null && photoBox.y < typeBox.y);
  const weight = await typeLine.evaluate((el) => Number(getComputedStyle(el).fontWeight)).catch(() => 0);
  check(`${label}: the type is on its own bold line`, weight >= 600 && (await typeLine.innerText()).trim().length > 0, `${weight} ${await typeLine.innerText().catch(() => "")}`);
  check(`${label}: one request to our photo route for the aircraft, by hex`, asked.length === 1 && /\/api\/photo\/[0-9a-f]{6}$/.test(asked[0]), asked.join(" "));
}

let check = () => {};

export async function cardPhotoChecks({ browser, base, check: report }) {
  check = report;
  for (const size of SIZES) {
    const at = `card photo ${size[0]}x${size[1]}`;
    // On the World map: a pick, its photo two and a half seconds late.
    {
      const { page, asked } = await opened(browser, `${base}/?fixture=1&photos=1${VIEW}`, size, { delay: LATE_MS });
      const card = await pick(page);
      check(`${at}: a pick on the World map opens the card`, card !== null && (await card.count()) === 1);
      if (card) {
        if ((await heightOf(page)) !== null) check(`${at}: a pick raises the Sheet to Half`, (await heightOf(page)) === "half", await heightOf(page));
        await photoChecks(page, card, `${at} World map`, { asked });
        if ((await heightOf(page)) !== null) {
          await sheetTo(page, "tucked");
          const sub = await card.locator("[data-sheet-head] [data-aircraft-sub]").innerText().catch(() => "");
          check(`${at}: Tucked, the type is in the title row`, sub.trim().length > 0 && sub === (await card.locator("[data-aircraft] p").first().textContent()), sub);
        }
      }
      await page.close();
    }
    // On the airport's screen: a pick of a movement's row, its photo late too.
    {
      const { page, asked } = await opened(browser, `${base}/?fixture=1&photos=1`, size, { delay: LATE_MS, ready: "#movements-rows button" });
      await page.locator("#movements-rows button").first().evaluate((el) => el.click()).catch(() => {});
      const card = page.locator(SELECTED).locator("visible=true");
      await card.waitFor({ timeout: 30_000 }).catch(() => {});
      check(`${at}: a pick on the airport's screen opens the card`, (await card.count()) === 1);
      if ((await card.count()) === 1) await photoChecks(page, card, `${at} airport`, { asked });
      await page.close();
    }
    // No photo, and a photo that will not load: no box, and the type first in the card.
    for (const [label, options] of [
      ["no photo", { photos: [] }],
      ["a broken image", { broken: true }],
    ]) {
      const { page } = await opened(browser, `${base}/?fixture=1&photos=1${VIEW}`, size, options);
      const card = await pick(page);
      if (card) {
        await sleep(2500);
        const left = await card.evaluate((el) => ({ room: el.querySelectorAll("[data-photo-room], [data-photo]").length, first: el.querySelector("[data-sheet-content]")?.firstElementChild?.hasAttribute("data-aircraft") ?? false }));
        check(`${at}: ${label} leaves no box and no gap: the type is first in the card`, left.room === 0 && left.first, JSON.stringify(left));
      } else check(`${at}: ${label}: a pick opens the card`, false);
      await page.close();
    }
  }

  // A followed flight, in the origin's Diorama: the photo and the type, and the cameras still in view at Half.
  for (const size of SIZES) {
    const at = `card photo ${size[0]}x${size[1]} followed`;
    const t0 = Date.now() / 1000;
    const { page, asked } = await opened(browser, `${base}/?fixture=1&photos=1&flight=${CALLSIGN}${VIEW}`, size, {
      delay: LATE_MS,
      // The flight lookup answered by a stub flying south out of Dallas-Fort Worth, as smoke-map-select.mjs does.
      setup: (p) =>
        p.route(`**/api/hex/${HEX}`, (route) => {
          const now = Date.now() / 1000;
          const aircraft = { id: HEX, callsign: CALLSIGN, typeCode: "A321", military: false, latitude: 32.88 - ((now - t0) * 85) / 111000, longitude: -97.06, altitudeFt: 4000 + (now - t0) * 30, onGround: false, groundSpeedKt: 165, trackDeg: 180, verticalRateFpm: 1800 };
          return route.fulfill({ json: { hex: HEX, time: now, aircraft } });
        }),
    });
    const card = page.locator(SELECTED).locator("visible=true");
    await card.waitFor({ timeout: 60_000 }).catch(() => {});
    await card.locator("[data-route]").waitFor({ timeout: 30_000 }).catch(() => {});
    await page.locator("[data-follow]").first().click().catch(() => {});
    // Judged by the pressed Follow button, and the journey's panel on the card (it no longer gives way to the route line between slow frames).
    await page.waitForFunction(() => document.querySelector("[data-follow='on']") !== null, null, { timeout: 60_000 }).catch(() => {});
    const following = (await page.locator("[data-follow='on']").count()) === 1;
    // The journey's panel stays on the card: once it is there (the journey's first figures take a status tick or two),
    // sampled every 100 ms for 4 s, it never gives way to the route line.
    await page.waitForFunction(() => document.querySelector("[data-flight-card] [data-journey]") !== null, null, { timeout: 15_000 }).catch(() => {});
    const panel = await page.evaluate(async () => {
      const seen = { on: 0, off: 0 };
      for (let i = 0; i < 40; i++) {
        seen[document.querySelector("[data-flight-card] [data-journey]") ? "on" : "off"]++;
        await new Promise((done) => setTimeout(done, 100));
      }
      return seen;
    });
    check(`${size[0]}x${size[1]} followed: the journey's panel stays on the card between frames`, panel.on === 40, JSON.stringify(panel));
    check(`${at}: Follow starts the journey, the card stays`, following, `${await page.locator(SELECTED).count()} cards`);
    if ((await heightOf(page)) !== null) await sheetTo(page, "half");
    const followed = page.locator(SELECTED).locator("visible=true").first();
    // The Diorama's card is a new one for the followed flight; its photo comes from the page's cache: still one request in all.
    await photoChecks(page, followed, at, { asked, late: false });
    // On a phone, the title row's Cameras button at Tucked raises the card to Half with its cameras in view, the photo above them or not.
    if ((await heightOf(page)) !== null) {
      await sheetTo(page, "tucked");
      await followed.getByRole("button", { name: "Cameras" }).click().catch(() => {});
      // Read as the button leaves it: the card's live lines (the journey's, its notes) may grow after.
      await atRest(page);
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    }
    const body = await followed.locator("[data-sheet-body]").boundingBox().catch(() => null);
    const groups = await followed.locator(`${CAMERAS}, [role='group'][aria-label='En-route camera']`).evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
    const inView = body !== null && groups.length > 0 && groups.every((g) => g.y >= body.y - 1 && g.y + g.height <= body.y + body.height + 1);
    check(`${at}: with the photo, the cameras are in the card's view (on a phone, by the Cameras button)`, inView, `${await heightOf(page)} ${JSON.stringify({ groups: groups.map((g) => [Math.round(g.y), Math.round(g.height)]), body })}`);
    await page.close();
  }

  // Followed on the World map, at a phone width: the En-route card (JBU1897, no route, so the journey stays on the
  // map) shows the photo and the type, as scripts/smoke-en-route-journey.mjs follows it.
  {
    const at = "card photo 390x844 en route";
    const t0 = Date.now() / 1000;
    // The picture is asked for at the pick and comes ten seconds later: after Follow, on the En-route card (five was
    // too few on a busy machine, where Follow and the Sheet's raise took longer than that).
    const { page, asked } = await opened(browser, `${base}/?fixture=1&fps=hold&photos=1#map=7/33.6/-84.4`, [390, 844], {
      delay: 4 * LATE_MS,
      setup: async (p) => {
        await flatTerrain(p);
        await p.route(`**/api/hex/${EN_ROUTE_HEX}`, (route) => {
          const now = Date.now() / 1000;
          const aircraft = { id: EN_ROUTE_HEX, callsign: EN_ROUTE_CALLSIGN, typeCode: "A320", military: false, latitude: 33.7, longitude: -85.4 - (now - t0) * 0.0021, altitudeFt: 11000, onGround: false, groundSpeedKt: 420, trackDeg: 270, verticalRateFpm: 800 };
          return route.fulfill({ json: { hex: EN_ROUTE_HEX, time: now, aircraft } });
        });
        await p.route(`**/api/flight/${EN_ROUTE_CALLSIGN}`, (route) => route.fulfill({ json: { callsign: EN_ROUTE_CALLSIGN, route: null } }));
      },
    });
    await selectOnMap(page, EN_ROUTE_HEX, { forgetRoute: EN_ROUTE_CALLSIGN }).catch(() => {});
    await page.locator(SELECTED).locator("visible=true").waitFor({ timeout: 15_000 }).catch(() => {});
    await page.getByRole("button", { name: "Follow this flight" }).locator("visible=true").first().click().catch(() => {});
    const card = page.locator("section[aria-label^='Followed flight']").locator("visible=true");
    await card.waitFor({ timeout: 30_000 }).catch(() => {});
    const enRoute = await card.locator("[role='group'][aria-label='En-route camera']").count();
    check(`${at}: Follow on the map opens the En-route card, its En-route camera switch on it`, (await card.count()) === 1 && enRoute === 1, `${await card.count()} cards, ${enRoute} switches`);
    if ((await card.count()) === 1) {
      await sheetTo(page, "half");
      await photoChecks(page, card, at, { asked });
      await sheetTo(page, "tucked");
      const sub = (await card.locator("[data-sheet-head] p").first().innerText().catch(() => "")).trim();
      check(`${at}: Tucked, the type leads the title row`, sub.startsWith("Airbus A320"), sub);
    }
    await page.close();
  }
}

// On its own: against a server already running.
if (process.argv[1] && process.argv[1].endsWith("smoke-card-photo.mjs")) {
  const results = [];
  let failures = 0;
  const report = (name, ok, detail = "") => {
    results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
    console.log(results.at(-1));
    if (!ok) failures++;
  };
  const browser = await launchChrome({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  try {
    await cardPhotoChecks({ browser, base: process.env.SMOKE_URL ?? "http://localhost:3155", check: report });
  } catch (error) {
    report("card photo run completed", false, String(error));
  } finally {
    await browser.close();
  }
  console.log(`\n${results.length - failures}/${results.length} checks passed`);
  process.exit(failures ? 1 : 0);
}
