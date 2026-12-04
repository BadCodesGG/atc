import type { Locator, Page } from "@playwright/test";
import { atRest, CAMERAS, heightOf, sheetTo } from "../../scripts/lib/sheet.mjs";
import { type AppPage, poll, steady } from "../support/app";
import { selectOnMap } from "../support/fiber";
import { CALLSIGN as EN_ROUTE_CALLSIGN, flatTerrainTiles, HEX as EN_ROUTE_HEX, stubApi, stubFlightLookup, stubFlyingHex } from "../support/stubs";
import { expect, test } from "../support/test";
import { stubWeather } from "../support/weather";

/**
 * Ported from scripts/smoke-card-photo.mjs (ticket criterion m): what the card says the aircraft is, on the frozen
 * fixture with our photo route (/api/photo/<hex>, which reads Planespotters' API on the server) answered by a stub: the
 * photo at the top of the card, credited and linked as the terms ask, one request per pick; the type on its own bold
 * line under it, and in the title row at Tucked; no photo, or one that will not load, leaves no box; a photo that
 * arrives late moves none of the card's controls; and a followed flight's card does the same. At a phone width and a
 * desktop one.
 *
 * Every check of the script is here under its name; the photo's checks run for each pick, as the script's
 * photoChecks did. Where the script went on past a wait that failed (a pick that opened no card, a route never shown)
 * the wait is a precondition here, asserted, so a red says which part failed. The script had no console check: here
 * the suite's clean console holds, but for the broken picture's own "Failed to load resource" (a stubbed 404).
 */

/** AAL972 (hex adacfd), the fixture's routed aircraft in the air near Dallas-Fort Worth: DFW to AUS. */
const HEX = "adacfd";
const CALLSIGN = "AAL972";
const VIEW = "#map=7/32.3/-97.1";
const SIZES = [
  [390, 844],
  [1440, 900],
] as const;
/** Our photo route: the page asks it, never Planespotters' API (which the CSP no longer lets the browser reach). */
const API = "/api/photo/";
const PIC = "https://t.plnspttrs.net/00000/stub_280.svg";
const LINK = "https://www.planespotters.net/photo/1/stub-aircraft?utm_source=api";
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="280"><rect width="420" height="280" fill="#789"/></svg>';
/** Our photo route's answer for an aircraft with one (src/app/api/photo/[hex]/route.ts): the five fields the card shows. */
const PHOTO = { src: PIC, width: 420, height: 280, link: LINK, photographer: "Test Photographer" };
/** How late the picture comes, ms, where it is not held for the measurement (a followed flight's, from the page's cache). */
const LATE_MS = 2500;
const SELECTED = "section[aria-label^='Selected flight']";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A picture held back until the test lets it go: photoChecks lets it go once it has measured the card's controls, so
 * the photo is late by the measurement, not by a guess at how long the card takes to open (a followed flight's
 * En-route card waits PLAYBACK_DELAY, 12 s, for its first fix under the fixture, which outran a fixed 10 s).
 */
function held(): { until: Promise<void>; release: () => void } {
  let release = () => {};
  const until = new Promise<void>((done) => (release = done));
  return { until, release };
}

/**
 * The photo route answering `photo` (null for none) for any hex, and its picture answering after `delay` ms, or once
 * `hold` is let go (or failing with `broken`); then the page opened at `query` and `hash`, once `ready` is attached.
 * Returns the photo route's requests, as they come.
 */
async function opened(app: AppPage, query: string, { hash = "", photo = PHOTO as typeof PHOTO | null, delay = 0, hold = null as Promise<void> | null, broken = false, ready = "main[data-on-map]" } = {}): Promise<string[]> {
  const page = app.page;
  const asked: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith(API)) asked.push(r.url());
  });
  // The bare canonical path, /api/photo/<hex> (aircraft-photo.ts photoRoute: one lower-case hex), and nothing else.
  await page.route((url) => /^\/api\/photo\/[0-9a-f]{6}$/.test(url.pathname), (route) => route.fulfill({ json: { photo } }));
  await page.route(PIC, async (route) => {
    // Measures time: the picture is answered `delay` ms late, as a slow CDN's, or held until the card is measured
    // (and let go when the page closes first, so a failed precondition leaves no route waiting).
    if (delay) await sleep(delay);
    if (hold) await Promise.race([hold, new Promise((done) => page.once("close", done))]);
    if (broken) return route.fulfill({ status: 404, body: "" }).catch(() => {});
    return route.fulfill({ body: SVG, contentType: "image/svg+xml", headers: { "access-control-allow-origin": "*" } }).catch(() => {});
  });
  await app.open(query, { hash });
  await page.locator(ready).first().waitFor({ state: "attached", timeout: 60_000 });
  return asked;
}

/** AAL972 picked on the World map with a click where it is drawn; its card, once open. */
async function pick(app: AppPage, what: string): Promise<Locator> {
  await selectOnMap(app.page, HEX);
  const card = app.page.locator(SELECTED).filter({ visible: true });
  await expect(card, what).toHaveCount(1, { timeout: 15_000 });
  return card;
}

/**
 * Every button's and link's box in the card, outside the photo, in order (by position only: a row's text changes as its
 * flight moves), down to the card's live part: the route or a journey's panel, whose figures change by the second, and
 * the airport's traffic rows under a followed flight, which come and go. The photo is above all of it, so a photo that
 * moved anything would move the controls counted here (the title row's, the En-route switch).
 */
const controlsOf = (card: Locator): Promise<string> =>
  card.evaluate((el) => {
    const live = el.querySelector("[data-sheet-content] > [data-route], [data-sheet-content] > [data-journey]");
    const listed = (b: Element) => live !== null && (live.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    return [...el.querySelectorAll("button, [role='radio'], a")]
      .filter((b) => !b.closest("[data-photo]") && !listed(b) && b.getClientRects().length)
      .map((b, i) => {
        const r = b.getBoundingClientRect();
        return `${i}@${Math.round(r.x)},${Math.round(r.y)}`;
      })
      .join(" ");
  });

/** The photo shows late without moving a control, credited and linked as given, on top of the type's bold line. */
async function photoChecks(page: Page, card: Locator, label: string, { asked, late = true, release }: { asked: string[]; late?: boolean; release?: () => void }): Promise<void> {
  // Measured once the Sheet stands still, and while the photo is still on its way (held until `release`, below).
  await atRest(page).catch(() => {});
  // A followed flight's card may have its photo from the page's cache already, so only a first pick proves "late".
  if (late) expect.soft(await card.locator("[data-photo]").isVisible(), `${label}: the controls are measured before the photo shows`).toBe(false);
  const before = await controlsOf(card);
  const sheetTop = (await page.locator("[data-sheet]").boundingBox())?.y;
  // Measured: the picture may come now.
  release?.();
  await card
    .locator("[data-photo]")
    .waitFor({ state: "visible", timeout: LATE_MS + 15_000 })
    .catch(() => {});
  const after = await steady(() => controlsOf(card), `${label}: the card's controls to hold still once the photo shows`).catch(() => controlsOf(card));
  const shown = {
    shows: await card.locator("[data-photo]").isVisible(),
    credited: (await card.locator("figcaption").innerText({ timeout: 5_000 }).catch(() => "")).includes("Test Photographer"),
    linked: await card
      .locator("[data-photo] a")
      .evaluateAll((as) => as.length === 2 && as.every((a) => a.getAttribute("href") === "https://www.planespotters.net/photo/1/stub-aircraft?utm_source=api" && !(a.getAttribute("rel") ?? "").includes("nofollow")))
      .catch(() => false),
    src: await card
      .locator("[data-photo] img")
      .getAttribute("src", { timeout: 5_000 })
      .catch(() => ""),
  };
  expect.soft(shown, `${label}: the photo shows, credited, the picture and its credit linked to the photo's page as given`).toEqual({ shows: true, credited: true, linked: true, src: PIC });
  const sheetTopAfter = (await page.locator("[data-sheet]").boundingBox())?.y;
  expect
    .soft({ some: before.length > 0, controls: after, sheetTop: sheetTopAfter }, `${label}: a photo arriving late moves none of the card's controls, nor the Sheet`)
    .toEqual({ some: true, controls: before, sheetTop });
  const photoBox = await card.locator("[data-photo]").boundingBox();
  const typeLine = card.locator("[data-aircraft] p").first();
  const typeBox = await typeLine.boundingBox();
  expect.soft(photoBox !== null && typeBox !== null && photoBox.y < typeBox.y, `${label}: the photo is at the top of the card, the type under it (${JSON.stringify({ photoBox, typeBox })})`).toBe(true);
  const weight = await typeLine.evaluate((el) => Number(getComputedStyle(el).fontWeight)).catch(() => 0);
  const typeText = await typeLine.innerText({ timeout: 5_000 }).catch(() => "");
  expect.soft(weight >= 600 && typeText.trim().length > 0, `${label}: the type is on its own bold line (${weight} ${typeText})`).toBe(true);
  expect.soft({ requests: asked.length, byHex: asked.length === 1 && /\/api\/photo\/[0-9a-f]{6}$/.test(asked[0]) }, `${label}: one request to our photo route for the aircraft, by hex (${asked.join(" ")})`).toEqual({ requests: 1, byHex: true });
}

for (const [width, height] of SIZES) {
  const size = `${width}x${height}`;
  const at = `card photo ${size}`;

  test.describe(`the card's photo and type, ${size}`, () => {
    test.use({ viewport: { width, height } });
    // The waits kept from the script add up past the config's 180 s on a slow software GPU.
    test.describe.configure({ timeout: 360_000 });

    test(`${size}: a pick on the World map shows the photo late, credited, above the type, moving nothing`, async ({ app, page }) => {
      const picture = held();
      const asked = await opened(app, "fixture=1&photos=1", { hash: VIEW, hold: picture.until });
      const card = await pick(app, `${at}: a pick on the World map opens the card`);
      if ((await heightOf(page)) !== null) expect.soft(await heightOf(page), `${at}: a pick raises the Sheet to Half`).toBe("half");
      await photoChecks(page, card, `${at} World map`, { asked, release: picture.release });
      if ((await heightOf(page)) !== null) {
        await sheetTo(page, "tucked");
        const sub = await card
          .locator("[data-sheet-head] [data-aircraft-sub]")
          .innerText({ timeout: 5_000 })
          .catch(() => "");
        const type = await card.locator("[data-aircraft] p").first().textContent({ timeout: 5_000 });
        expect.soft(sub.trim().length > 0 && sub === type, `${at}: Tucked, the type is in the title row (${sub})`).toBe(true);
      }
    });

    test(`${size}: a pick on the airport's screen shows the photo late, credited, above the type, moving nothing`, async ({ app, page }) => {
      const picture = held();
      const asked = await opened(app, "fixture=1&photos=1", { hold: picture.until, ready: "#movements-rows button" });
      await page
        .locator("#movements-rows button")
        .first()
        .evaluate((el) => (el as HTMLElement).click())
        .catch(() => {});
      const card = page.locator(SELECTED).filter({ visible: true });
      await expect(card, `${at}: a pick on the airport's screen opens the card`).toHaveCount(1, { timeout: 30_000 });
      await photoChecks(page, card, `${at} airport`, { asked, release: picture.release });
    });

    test(`${size}: no photo leaves no box and no gap, the type first in the card`, async ({ app }) => {
      await opened(app, "fixture=1&photos=1", { hash: VIEW, photo: null });
      const card = await pick(app, `${at}: no photo: a pick opens the card`);
      const leftOf = () => card.evaluate((el) => ({ room: el.querySelectorAll("[data-photo-room], [data-photo]").length, first: el.querySelector("[data-sheet-content]")?.firstElementChild?.hasAttribute("data-aircraft") ?? false }));
      // The room is kept from the pick until the photo route's answer (or the picture's failure) is known, then goes.
      const left = await poll(leftOf, (l) => l.room === 0, { timeout: 15_000, what: "the photo's room to go" }).catch(() => leftOf());
      expect.soft(left, `${at}: no photo leaves no box and no gap: the type is first in the card`).toEqual({ room: 0, first: true });
    });

    test(`${size}: a followed flight's card in the origin's Diorama keeps its panel, shows the photo and the type, and its cameras in view`, async ({ app, page }) => {
      // The flight's own reads: flying south out of Dallas-Fort Worth, climbing, so the route DFW to AUS fits (src/lib/route-fit.ts).
      const t0 = Date.now() / 1000;
      await stubApi(page, `/api/hex/${HEX}`, (route) => {
        const now = Date.now() / 1000;
        const aircraft = { id: HEX, callsign: CALLSIGN, typeCode: "A321", military: false, latitude: 32.88 - ((now - t0) * 85) / 111000, longitude: -97.06, altitudeFt: 4000 + (now - t0) * 30, onGround: false, groundSpeedKt: 165, trackDeg: 180, verticalRateFpm: 1800 };
        return route.fulfill({ json: { hex: HEX, time: now, aircraft } });
      });
      await stubWeather(page, 180);
      const asked = await opened(app, `fixture=1&photos=1&flight=${CALLSIGN}`, { hash: VIEW, delay: LATE_MS });
      const card = page.locator(SELECTED).filter({ visible: true });
      await expect(card, `${at} followed: the link opens the flight's card`).toHaveCount(1, { timeout: 60_000 });
      // Precondition: the route shows (it fits what the aircraft is doing), so Follow has an origin's Diorama to land on.
      // Read as text, not as visible: on a phone the link opens the card Tucked, its body (the route line) out of sight.
      await expect(card.locator("[data-route]"), `${at} followed: the card shows the flight's route, DFW to AUS`).toContainText("DFW", { timeout: 30_000 });
      await expect(card.locator("[data-route]"), `${at} followed: the card shows the flight's route, DFW to AUS`).toContainText("AUS");
      await page.locator("[data-follow]").filter({ visible: true }).first().click();
      // Judged by the pressed Follow button, and the journey's panel on the card (it no longer gives way to the route line between slow frames).
      await page
        .locator("[data-follow='on']")
        .first()
        .waitFor({ state: "attached", timeout: 60_000 })
        .catch(() => {});
      const following = (await page.locator("[data-follow='on']").count()) === 1;
      // The journey's panel stays on the card: once it is there (the journey's first figures take a status tick or two),
      // sampled every 100 ms for 4 s, it never gives way to the route line.
      await page
        .locator("[data-flight-card] [data-journey]")
        .first()
        .waitFor({ state: "attached", timeout: 15_000 })
        .catch(() => {});
      const panel = await page.evaluate(async () => {
        const seen = { on: 0, off: 0 };
        for (let i = 0; i < 40; i++) {
          seen[document.querySelector("[data-flight-card] [data-journey]") ? "on" : "off"]++;
          await new Promise((done) => setTimeout(done, 100));
        }
        return seen;
      });
      expect.soft(panel, `${size} followed: the journey's panel stays on the card between frames`).toEqual({ on: 40, off: 0 });
      expect.soft(following, `${at} followed: Follow starts the journey, the card stays (${await page.locator(SELECTED).count()} cards)`).toBe(true);
      if ((await heightOf(page)) !== null) await sheetTo(page, "half");
      const followed = page.locator(SELECTED).filter({ visible: true }).first();
      // The Diorama's card is a new one for the followed flight; its photo comes from the page's cache: still one request in all.
      await photoChecks(page, followed, `${at} followed`, { asked, late: false });
      // On a phone, the title row's Cameras button at Tucked raises the card to Half with its cameras in view, the photo above them or not.
      if ((await heightOf(page)) !== null) {
        await sheetTo(page, "tucked");
        await followed
          .getByRole("button", { name: "Cameras" })
          .click({ timeout: 10_000 })
          .catch(() => {});
        // Read as the button leaves it: the card's live lines (the journey's, its notes) may grow after.
        await atRest(page);
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      }
      const body = await followed
        .locator("[data-sheet-body]")
        .boundingBox({ timeout: 5_000 })
        .catch(() => null);
      const groups = await followed.locator(`${CAMERAS}, [role='group'][aria-label='En-route camera']`).evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as { y: number; height: number }));
      const inView = body !== null && groups.length > 0 && groups.every((g) => g.y >= body.y - 1 && g.y + g.height <= body.y + body.height + 1);
      expect
        .soft(inView, `${at} followed: with the photo, the cameras are in the card's view (on a phone, by the Cameras button) (${await heightOf(page)} ${JSON.stringify({ groups: groups.map((g) => [Math.round(g.y), Math.round(g.height)]), body })})`)
        .toBe(true);
    });
  });

  test.describe(`the card's photo when it will not load, ${size}`, () => {
    // The broken picture is a stubbed 404, which Chrome reports as "Failed to load resource": let only that through.
    test.use({ viewport: { width, height }, cleanConsole: false });
    test.describe.configure({ timeout: 300_000 });

    test(`${size}: a broken image leaves no box and no gap, the type first in the card`, async ({ app, consoleProblems }) => {
      await opened(app, "fixture=1&photos=1", { hash: VIEW, broken: true });
      const card = await pick(app, `${at}: a broken image: a pick opens the card`);
      const leftOf = () => card.evaluate((el) => ({ room: el.querySelectorAll("[data-photo-room], [data-photo]").length, first: el.querySelector("[data-sheet-content]")?.firstElementChild?.hasAttribute("data-aircraft") ?? false }));
      // The room is kept from the pick until the photo route's answer (or the picture's failure) is known, then goes.
      const left = await poll(leftOf, (l) => l.room === 0, { timeout: 15_000, what: "the photo's room to go" }).catch(() => leftOf());
      expect.soft(left, `${at}: a broken image leaves no box and no gap: the type is first in the card`).toEqual({ room: 0, first: true });
      expect.soft(consoleProblems.filter((p) => !/Failed to load resource/.test(p)), "the console stays clean but for the broken picture").toEqual([]);
    });
  });
}

test.describe("the En-route card's photo and type, 390x844", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test.describe.configure({ timeout: 360_000 });

  test("390x844: a flight followed on the World map shows its photo late on the En-route card, the type leading the title row at Tucked", async ({ app, page }) => {
    const at = "card photo 390x844 en route";
    // JBU1897 cruising west, no route, so the journey stays on the map (support/stubs.ts), and the terrain answered flat.
    await flatTerrainTiles(page);
    await stubFlyingHex(page, { hex: EN_ROUTE_HEX, callsign: EN_ROUTE_CALLSIGN, latitude: 33.7, longitude: -85.4, altitudeFt: 11_000, groundSpeedKt: 420, trackDeg: 270, verticalRateFpm: 800 });
    await stubFlightLookup(page, EN_ROUTE_CALLSIGN, { callsign: EN_ROUTE_CALLSIGN, route: null });
    // The picture is asked for at the pick and held until the En-route card's controls are measured: under the fixture
    // the card waits PLAYBACK_DELAY (12 s) after Follow for its first fix, so no fixed delay is safely late enough.
    const picture = held();
    const asked = await opened(app, "fixture=1&photos=1", { hash: "#map=7/33.6/-84.4", hold: picture.until });
    await selectOnMap(page, EN_ROUTE_HEX, { forgetRoute: EN_ROUTE_CALLSIGN });
    await expect(app.selectedCard).toBeVisible({ timeout: 15_000 });
    await app.follow();
    const card = app.journeyCard;
    await card
      .first()
      .waitFor({ timeout: 30_000 })
      .catch(() => {});
    const counts = { cards: await card.count(), switches: await card.locator("[role='group'][aria-label='En-route camera']").count() };
    expect(counts, `${at}: Follow on the map opens the En-route card, its En-route camera switch on it`).toEqual({ cards: 1, switches: 1 });
    await sheetTo(page, "half");
    await photoChecks(page, card, at, { asked, release: picture.release });
    await sheetTo(page, "tucked");
    const sub = (
      await card
        .locator("[data-sheet-head] p")
        .first()
        .innerText({ timeout: 5_000 })
        .catch(() => "")
    ).trim();
    expect.soft(sub, `${at}: Tucked, the type leads the title row`).toMatch(/^Airbus A320/);
  });
});
