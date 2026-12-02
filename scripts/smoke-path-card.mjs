/**
 * Smoke checks for the Journey card's Landing line (CONTEXT.md) and the way left in the 3D cameras, on the recorded
 * Atlanta to Charlotte flight (`?fixture=journey`), followed out of Atlanta to cruise, at 1440x900 and 375x812:
 *
 * - The card says where it is landing, the likely runway, about how long and how far along the line the map draws
 *   ahead of it: its miles are the length of that line (the estimate and the approach), not the straight way.
 * - The line's text changes at most about once a second.
 * - In Chase the map still draws the way left (the dashed estimate) on the ground, and the line stays on the card.
 *
 * Screenshots of Map and Chase at both sizes go to SMOKE_SHOTS when it is set. On its own, against a server
 * already running:
 *
 *   SMOKE_URL=http://localhost:3143 SMOKE_SHOTS=<dir> node scripts/smoke-path-card.mjs
 *
 * The page exposes no handle on its map, so the checks reach it through React's fiber, as the other smokes do.
 */

import { launchChrome } from "./lib/chrome.mjs";
import { flatTerrain } from "./lib/en-route.mjs";
import { GLOBE, sleep, waitForTruthy } from "./lib/page.mjs";
import { sheetTo } from "./lib/sheet.mjs";

const LINE = /^Landing CLT, likely runway \w+, about \d+ (min|hr( \d+ min)?), [\d,]+ mi to go$/;
const FOLLOWED = "section[aria-label^='Followed flight']";
const LANDING = `${FOLLOWED} [data-landing]`;
/** The recording at a quarter of its pace: time for Map and every 3D camera before the descent. */
const QUERY = "/?fixture=journey&flight=DAL1947&fixtureFrom=150&pace=0.25&fps=hold";

/** The card's Landing line, and the length in statute miles of the line the map holds ahead of the flight (and of the straight way). */
const SAMPLE = `(() => {
  const g = ${GLOBE};
  const line = (part) => g?.journeyData.features.find((f) => f.properties.part === part)?.geometry.coordinates ?? [];
  const R = 6371008.8;
  const rad = Math.PI / 180;
  const metres = (pts) => {
    let m = 0;
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      const h = Math.sin(((b[1] - a[1]) * rad) / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(((b[0] - a[0]) * rad) / 2) ** 2;
      m += 2 * R * Math.asin(Math.sqrt(h));
    }
    return m;
  };
  const [left, approach, climbOut] = [line("left"), line("approach"), line("climb-out")];
  const all = [...climbOut, ...left, ...approach];
  return {
    landing: document.querySelector(${JSON.stringify(LANDING)})?.textContent ?? null,
    card: document.querySelector(${JSON.stringify(FOLLOWED)})?.innerText.replace(/\\s+/g, " ") ?? "",
    drawnMi: (metres(climbOut) + metres(left) + metres(approach)) / 1609.344,
    straightMi: all.length > 1 ? metres([all[0], all.at(-1)]) / 1609.344 : null,
    parts: { left: left.length, approach: approach.length },
  };
})()`;

/** Follows DAL1947 out of Atlanta until its card is cruising with a Landing line; `stuck` says why not. */
async function cruising(browser, base, viewport) {
  const page = await browser.newPage({ viewport, ...(viewport.width < 768 && { isMobile: true, hasTouch: true }) });
  const problems = [];
  page.on("pageerror", (e) => problems.push(String(e)));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && problems.push(m.text()));
  await flatTerrain(page);
  await page.goto(`${base}${QUERY}`);
  const card = page.locator("section[aria-label^='Selected flight']");
  await page.waitForFunction(() => document.querySelector("section[aria-label^='Selected flight'] h2")?.textContent === "DAL1947", null, { timeout: 120_000 });
  await page.waitForFunction(() => /Departing/.test(document.querySelector("section[aria-label^='Selected flight']")?.textContent ?? ""), null, { timeout: 120_000 }).catch(() => {});
  const follow = card.getByRole("button", { name: "Follow this flight" }).last();
  let started = false;
  for (let attempt = 1; attempt <= 3 && !started; attempt++) {
    if ((await follow.getAttribute("aria-pressed")) === "true") await follow.click();
    await follow.click();
    started = await page.waitForFunction(() => !!document.querySelector("[data-journey]"), null, { timeout: 30_000 }).then(() => true, () => false);
  }
  if (!started) return { page, problems, stuck: "Follow was pressed three times and no journey started" };
  // Read by its text, not as drawn: on a phone the Sheet may stand tucked, the card's body out of sight.
  const there = await waitForTruthy(page, `/Cruising/.test(document.querySelector(${JSON.stringify(FOLLOWED)})?.textContent ?? "") && !!document.querySelector(${JSON.stringify(LANDING)})`, 900_000).then(
    () => true,
    () => false,
  );
  return { page, problems, stuck: there ? null : `never cruising with a Landing line: ${(await page.evaluate(SAMPLE)).card.slice(0, 200)}` };
}

/** When the Landing line's text changed over `ms`, watched in the page: how many times, and the shortest gap between two, ms. */
async function changesOver(page, ms) {
  await page.evaluate(`(() => {
    const at = (window.__landingChanges = []);
    // The records of one commit come together: a change is one group of them.
    new MutationObserver(() => { const now = performance.now(); if (!at.length || now - at.at(-1) > 50) at.push(now); }).observe(document.querySelector(${JSON.stringify(LANDING)}), { characterData: true, childList: true, subtree: true });
  })()`);
  await sleep(ms);
  const at = await page.evaluate("window.__landingChanges");
  return { count: at.length, gap: Math.round(Math.min(...at.slice(1).map((t, i) => t - at[i]))) };
}

export async function pathCardChecks({ browser, base, check, shots = null }) {
  for (const [size, viewport] of [
    ["1440x900", { width: 1440, height: 900 }],
    ["375x812", { width: 375, height: 812 }],
  ]) {
    const phone = viewport.width < 768;
    const { page, problems, stuck } = await cruising(browser, base, viewport);
    try {
      check(`path card ${size}: the flight reaches cruise with a Landing line on its card`, stuck === null, stuck ?? "");
      if (stuck) continue;
      if (phone) await sheetTo(page, "half");
      const s = await page.evaluate(SAMPLE);
      check(`path card ${size}: the line says where it lands, the likely runway, about how long and how far`, LINE.test(s.landing ?? ""), s.landing ?? "none");
      const changes = await changesOver(page, 8000);
      // It does change (the flight moves a mile in a few seconds of the recording), and never sooner than the second it is held for.
      check(`path card ${size}: the line changes, at most once a second`, changes.count >= 2 && changes.gap >= 950, `${changes.count} changes in 8 s, the closest ${changes.gap} ms apart`);
      await page.locator(LANDING).scrollIntoViewIfNeeded();
      check(`path card ${size}: the line shows on the card`, await page.locator(LANDING).isVisible());
      if (shots) await page.screenshot({ path: `${shots}/path-card-map-${size}.png` });
      if (phone && shots) {
        // At Half the line can sit under the foot of the Sheet's body: the whole card, Full.
        await sheetTo(page, "full");
        await page.screenshot({ path: `${shots}/path-card-map-${size}-sheet-full.png` });
        await sheetTo(page, "half");
      }

      await page.getByRole("group", { name: "En-route camera" }).getByRole("button", { name: "Chase", exact: true }).click();
      const chased = await waitForTruthy(page, `(() => { const g = ${GLOBE}; return !!g && g.enRouteCamera === "chase" && !!g.map.getTerrain() && g.enRoute.share > 0.99; })()`, 90_000).then(
        () => true,
        () => false,
      );
      await sleep(3000);
      const drawn = await page.evaluate(`(() => {
        const m = ${GLOBE}.map;
        return {
          visible: ["journey-left", "journey-procedure"].every((id) => m.getLayoutProperty(id, "visibility") !== "none"),
          left: m.queryRenderedFeatures({ layers: ["journey-left"] }).length,
          pitch: Math.round(m.getPitch()),
        };
      })()`);
      check(`path card ${size}: in Chase the map draws the dashed estimate ahead of the aircraft, on the terrain`, chased && drawn.visible && drawn.left > 0, JSON.stringify(drawn));
      if (shots) await page.screenshot({ path: `${shots}/path-card-chase-${size}.png` });
      // Whole miles on the card, whole NM beside it, the field's reference point a mile from the threshold: 2.5 mi between
      // them at most, half the dogleg, so a card measuring the straight way fails.
      // The card's Landing line and its "NM to go" (straight to the field) as React commits them together, the moment the
      // line changes: one fix, one instant. The page draws a frame a second or slower on software GL and its timers run
      // late, so the line drawn on the map and the card's text are never read at quite the same moment: what is compared
      // is the line's dogleg over the straight way, which changes slowly, not its whole length.
      const c = await page.evaluate(`new Promise((resolve) => {
        const el = document.querySelector(${JSON.stringify(LANDING)});
        const toGo = () => [...document.querySelectorAll(${JSON.stringify(`${FOLLOWED} [data-journey] span`)})].map((e) => e.textContent).find((t) => / NM to go$/.test(t)) ?? null;
        const done = () => resolve({ ...${SAMPLE}, toGo: toGo() });
        new MutationObserver((_, o) => { o.disconnect(); done(); }).observe(el, { characterData: true, childList: true, subtree: true });
        setTimeout(done, 5000);
      })`);
      const inChase = c.landing ?? "";
      check(`path card ${size}: the Landing line stays on the card in Chase`, LINE.test(inChase), inChase || "none");
      const mi = Number((/([\d,]+) mi to go/.exec(inChase)?.[1] ?? "NaN").replace(/,/g, ""));
      const straightMi = Number((/([\d,]+) NM to go/.exec(c.toGo ?? "")?.[1] ?? "NaN").replace(/,/g, "")) * 1.150779;
      const dogleg = c.drawnMi - c.straightMi;
      check(
        `path card ${size}: its miles are along the line drawn ahead (the estimate and the approach), not the straight way`,
        c.parts.left > 1 && c.parts.approach > 1 && dogleg > 5 && Math.abs(mi - (straightMi + dogleg)) <= 2.5,
        `${mi} mi on the card; ${straightMi.toFixed(1)} mi straight on the card plus the drawn line's ${dogleg.toFixed(1)} mi over the straight way is ${(straightMi + dogleg).toFixed(1)}`,
      );
      const wide = await page.evaluate(`(() => { const m = ${GLOBE}.map; return [m.getPaintProperty("journey-left", "line-width"), m.getPaintProperty("journey-flown", "line-width")]; })()`);
      check(`path card ${size}: in a 3D camera the way left and the way flown are drawn wider than on Map`, wide[0] === 3 && wide[1] === 3.2, JSON.stringify(wide));
      if (!phone) {
        // The other 3D cameras, briefly each: the way left is in the frame (Side looks level, so its line lies low across the frame).
        for (const camera of ["Cockpit", "Side", "Top"]) {
          await page.getByRole("group", { name: "En-route camera" }).getByRole("button", { name: camera, exact: true }).click();
          const drawnBefore = await page.evaluate(`${GLOBE}.map.getLayer("en-route-aircraft")?.implementation.drawnFrames ?? 0`);
          // Settled: the camera's share whole, every tile in, and the aircraft drawn a few frames since.
          const on = await waitForTruthy(
            page,
            `(() => { const g = ${GLOBE}; const l = g && g.map.getLayer("en-route-aircraft"); return !!g && g.enRouteCamera === ${JSON.stringify(camera.toLowerCase())} && g.enRoute.share > 0.99 && g.map.areTilesLoaded() && !!l && l.implementation.drawnFrames > ${drawnBefore} + 3; })()`,
            90_000,
          ).then(() => true, () => false);
          const seen = await page.evaluate(`(() => {
            const g = ${GLOBE};
            const m = g.map;
            const left = g.journeyData.features.find((f) => f.properties.part === "left")?.geometry.coordinates ?? [];
            const c = m.getCanvas();
            const inFrame = left.map((p) => m.project(p)).filter((p) => p.x >= 0 && p.y >= 0 && p.x <= c.clientWidth && p.y <= c.clientHeight).length;
            const below = left.map((p) => m.project(p)).filter((p) => p.y > c.clientHeight).length;
            return { drawn: m.queryRenderedFeatures({ layers: ["journey-left", "journey-procedure"] }).length, inFrame, below, of: left.length, share: g.enRoute.share, pitch: Math.round(m.getPitch()), tiles: m.areTilesLoaded() };
          })()`);
          check(`path card ${size}: in ${camera} the map draws the way left`, on && seen.drawn > 0, JSON.stringify({ settled: on, ...seen }));
          if (shots) await page.screenshot({ path: `${shots}/path-card-${camera.toLowerCase()}-${size}.png` });
        }
      }
      if (phone && shots) {
        // A 3D camera tucks the Sheet on a phone: the line is on the card, raised.
        await sheetTo(page, "full");
        await page.screenshot({ path: `${shots}/path-card-chase-${size}-sheet-full.png` });
      }
      check(`path card ${size}: no console errors`, problems.length === 0, problems.slice(0, 3).join(" | "));
    } finally {
      await page.close();
    }
  }
}

// On its own: against a server already running.
if (process.argv[1] && process.argv[1].endsWith("smoke-path-card.mjs")) {
  const results = [];
  let failures = 0;
  const check = (name, ok, detail = "") => {
    results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
    console.log(results.at(-1));
    if (!ok) failures++;
  };
  const args = process.env.HEADED ? ["--ignore-gpu-blocklist"] : ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
  const browser = await launchChrome({ headless: !process.env.HEADED, args });
  try {
    await pathCardChecks({ browser, base: process.env.SMOKE_URL ?? `http://localhost:${process.env.SMOKE_PORT ?? 3143}`, check, shots: process.env.SMOKE_SHOTS ?? null });
  } catch (error) {
    check("path card run completed", false, String(error));
  } finally {
    await browser.close();
  }
  console.log(`\n${results.length - failures}/${results.length} checks passed`);
  process.exit(failures ? 1 : 0);
}
