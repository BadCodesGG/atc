/**
 * Smoke check for criterion k of the Sheet: no control off the screen, under another or smaller than 44 px (by
 * bounding rects, smoke-phone.mjs's sweep) at every size the Sheet is laid out for, portrait phones from 320 to
 * 440, short landscape windows, tablets and desktops, in all three Themes, and in each state the page has: the
 * airport, the World map, a card, a flight followed flat and in a 3D camera, search, the menu and a replay.
 * scripts/smoke.mjs runs it with the rest; on its own, against a server already running:
 *
 *   SMOKE_URL=http://localhost:3133 node scripts/smoke-fit.mjs [theme]
 */

import { launchChrome } from "./lib/chrome.mjs";
import { CALLSIGN, flatTerrain, HEX, STATE } from "./lib/en-route.mjs";
import { GLOBE, selectOnMap, sleep, waitForTruthy } from "./lib/page.mjs";
import { CARD, closeMenu, FOLLOW, openMenu, press, ROWS, searchFor } from "./lib/sheet.mjs";
import { sweep, THEMES } from "./smoke-phone.mjs";

/** Every size criterion k names: portrait phones, then the short landscape windows, tablets and desktops the Sheet docks on. */
const SIZES = [
  ...[320, 344, 375, 390, 430, 440].map((width) => ({ width, height: 844 })),
  { width: 956, height: 440 },
  { width: 667, height: 375 },
  { width: 768, height: 1024 },
  { width: 820, height: 1180 },
  { width: 1280, height: 800 },
  { width: 1920, height: 1080 },
];

/** At each size, what the sweep finds: with nothing open over the page (`closed`) each control is also what a tap at its middle finds. */
async function across(page, closed) {
  const found = [];
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await sleep(250);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    // A height or a panel on its way there is judged where it comes to rest.
    await waitForTruthy(page, `document.querySelector("[data-sheet]")?.dataset.moving === undefined`, 10_000).catch(() => {});
    for (const f of await page.evaluate(sweep, closed)) found.push(`${size.width}x${size.height}: ${f}`);
  }
  return found;
}

/** Counts what the page throws, so a fault thrown every frame (a camera at NaN) fails the run rather than passing unseen. */
function errorsOf(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e).split("\n")[0]));
  return errors;
}

/** The map's flight fixture: HEX flying west at 420 kt, out of the fixture's sky, with no route. */
async function flyingWest(page) {
  await flatTerrain(page);
  const t0 = Date.now() / 1000;
  await page.route(`**/api/hex/${HEX}`, (r) => {
    const now = Date.now() / 1000;
    return r.fulfill({ json: { hex: HEX, time: now, aircraft: { id: HEX, callsign: CALLSIGN, typeCode: "A320", military: false, latitude: 33.7, longitude: -85.4 - (now - t0) * 0.0021, altitudeFt: 11000, onGround: false, groundSpeedKt: 420, trackDeg: 270, verticalRateFpm: 800 } } });
  });
  await page.route(`**/api/flight/${CALLSIGN}`, (r) => r.fulfill({ json: { callsign: CALLSIGN, route: null } }));
}

/**
 * A tall window with the Sheet docked leaves a narrow strip beside it. The Diorama once fitted the whole field
 * into that strip, which stood its camera past the far plane, at NaN: every frame threw on the map's padding,
 * and Follow on the World map never started there (820x1180). The pick and Follow are made at that size.
 */
export async function tallDockedChecks({ browser, base, check }) {
  for (const size of [SIZES.find((s) => s.width === 820), SIZES.find((s) => s.width === 768)]) {
    const page = await browser.newPage({ viewport: size });
    const errors = errorsOf(page);
    const at = `${size.width}x${size.height}`;
    try {
      await page.route(/rainviewer\.com/, (route) => route.abort());
      await flyingWest(page);
      await page.goto(`${base}/?fixture=1&fps=hold#map=7/33.6/-84.4`);
      await page.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
      await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
      await page.locator(CARD).waitFor({ timeout: 15_000 });
      await press(page, `${FOLLOW}[data-follow='off']`);
      const started = await page.getByRole("group", { name: "En-route camera" }).waitFor({ state: "attached", timeout: 30_000 }).then(() => true, () => false);
      check(`fit ${at}: Follow on the World map starts with the Sheet docked beside a narrow strip (the En-route cameras show)`, started, await page.evaluate(() => [...document.querySelectorAll("[data-follow]")].map((b) => b.dataset.follow).join()));
    } catch (error) {
      check(`fit ${at}: the tall docked window's run completed`, false, String(error).split("\n")[0]);
    } finally {
      check(`fit ${at}: the page threw nothing (a Diorama camera at NaN throws every frame)`, errors.length === 0, `${errors.length}: ${errors[0] ?? ""}`);
      await page.close();
    }
  }
}

export async function fitChecks({ browser, base, check, themes = THEMES }) {
  /** What each page threw, judged as it closes. */
  const thrown = new Map();
  const threwNothing = (page, what) => {
    const errors = thrown.get(page) ?? [];
    check(`fit ${what}: the page threw nothing at any size`, errors.length === 0, `${errors.length}: ${errors[0] ?? ""}`);
  };
  for (const theme of themes) {
    const themed = theme === "light" ? "" : `&theme=${theme}`;
    const judge = async (page, state, closed = true) => {
      const found = await across(page, closed);
      check(`fit ${theme}, ${state}: at ${SIZES.length} sizes no control is off the screen, under another or under 44 px`, found.length === 0, found.slice(0, 5).join("; ") + (found.length > 5 ? `; and ${found.length - 5} more` : ""));
    };
    const fresh = async (path) => {
      const page = await browser.newPage({ viewport: SIZES[3] });
      thrown.set(page, errorsOf(page));
      // The radar's frames come from a third party; this is only about where things stand.
      await page.route(/rainviewer\.com/, (route) => route.abort());
      await page.goto(`${base}${path}`);
      return page;
    };

    // The airport, then what opens over it, then a card and a flight followed in its Diorama.
    const airport = await fresh(`/?fixture=1&fps=hold${themed}`);
    try {
      await airport.locator("#movements-rows li").first().waitFor({ state: "attached", timeout: 60_000 });
      await sleep(1000);
      await judge(airport, "airport");
      await searchFor(airport, "DAL");
      await sleep(400);
      await judge(airport, "search", false);
      await airport.keyboard.press("Escape");
      await airport.keyboard.press("Escape");
      await openMenu(airport);
      await judge(airport, "menu", false);
      await closeMenu(airport);
      const replay = airport.getByRole("button", { name: "10x", exact: true });
      await replay.first().evaluate((el) => el.click());
      await sleep(600);
      await judge(airport, "replay");
      await airport.locator("button:has([data-live])").first().evaluate((el) => el.click());
      await airport.setViewportSize(SIZES[3]);
      await airport.locator(ROWS).first().evaluate((el) => el.click());
      await airport.locator(CARD).waitFor({ timeout: 30_000 });
      await sleep(600);
      await judge(airport, "card");
      await press(airport, `${FOLLOW}[data-follow='off']`);
      // In its own airport's Diorama a followed flight keeps its card (the Journey's card is the map's), its Follow on.
      await airport.locator(`${FOLLOW}[data-follow='on']`).waitFor({ timeout: 30_000 });
      await sleep(600);
      await judge(airport, "following in the Diorama");
    } catch (error) {
      check(`fit ${theme}: the airport's states ran`, false, String(error).split("\n")[0]);
    } finally {
      threwNothing(airport, `${theme}, the airport`);
      await airport.close();
    }

    // The World map with nothing picked, a flight picked on it, followed flat and in Chase.
    const page = await browser.newPage({ viewport: SIZES[3] });
    thrown.set(page, errorsOf(page));
    try {
      await page.route(/rainviewer\.com/, (route) => route.abort());
      await flyingWest(page);
      await page.goto(`${base}/?fixture=1&fps=hold${themed}#map=7/33.6/-84.4`);
      await page.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
      await waitForTruthy(page, `!!${GLOBE} && ${GLOBE}.drawn.length > 0`, 60_000);
      await sleep(1000);
      await judge(page, "World map");
      await page.setViewportSize(SIZES[3]);
      await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
      await page.locator(CARD).waitFor({ timeout: 15_000 });
      await judge(page, "a card on the World map");
      await page.setViewportSize(SIZES[3]);
      await press(page, `${FOLLOW}[data-follow='off']`);
      const cameras = page.getByRole("group", { name: "En-route camera" });
      await cameras.waitFor({ state: "attached", timeout: 30_000 });
      await sleep(1000);
      await judge(page, "following on the World map");
      await page.setViewportSize(SIZES[3]);
      await cameras.getByRole("button", { name: "Chase", exact: true }).evaluate((el) => el.click());
      await waitForTruthy(page, `(() => { const s = ${STATE}; return s && s.camera === "chase" && s.drawn > 2; })()`, 60_000);
      await judge(page, "following in Chase");
    } catch (error) {
      check(`fit ${theme}: the World map's states ran`, false, String(error).split("\n")[0]);
    } finally {
      threwNothing(page, `${theme}, the World map`);
      await page.close();
    }
  }
}

// On its own: against a server already running.
if (process.argv[1] && process.argv[1].endsWith("smoke-fit.mjs")) {
  let failures = 0;
  let total = 0;
  const check = (name, ok, detail = "") => {
    total++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
    if (!ok) failures++;
  };
  const browser = await launchChrome({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  try {
    const base = process.env.SMOKE_URL ?? "http://localhost:3133";
    await tallDockedChecks({ browser, base, check });
    await fitChecks({ browser, base, check, themes: process.argv[2] ? [process.argv[2]] : undefined });
  } catch (error) {
    check("fit run completed", false, String(error));
  } finally {
    await browser.close();
  }
  console.log(`\n${total - failures}/${total} checks passed`);
  process.exit(failures ? 1 : 0);
}
