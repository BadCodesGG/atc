/**
 * Smoke checks for the Journey card's Landing line (CONTEXT.md) and the way left in every camera, on the recorded
 * Atlanta to Charlotte flight (`?fixture=journey`), followed out of Atlanta, at 1440x900 and 375x812:
 *
 * - On Map, at cruise: the card says where it is landing, the likely runway, about how long and how far along the
 *   line the map draws ahead of it; the line changes at most about once a second; the card gives no straight
 *   "NM to go" beside it (it says one thing).
 * - In Chase, Cockpit, Side and Top, each while the flight is en route: the way left is drawn in the air
 *   (way-aloft-layer.ts) in place of the map's lines on the ground, its points are in the frame, and the map's
 *   frame changes at them when that layer alone is hidden; the card's miles are the length of that line, not the
 *   straight way. Back on Map the ground lines return.
 *
 * The cameras run on a page that reaches cruise at the recording's full pace and then plays it a hundred times
 * slower (`&pace=0.01&paceFrom=960`), so software GL has time to settle each camera long before Charlotte.
 * Screenshots of all five cameras at both sizes go to SMOKE_SHOTS when it is set. On its own, against a server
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
/** The recording at a quarter of its pace: the Landing line changes every second or so at cruise. */
const MAP_QUERY = "/?fixture=journey&flight=DAL1947&fixtureFrom=150&pace=0.25&fps=hold";
/** At full pace to cruise (recorded second 960), then a hundred times slower: about 15 minutes of wall time en route. */
const CAMERA_QUERY = "/?fixture=journey&flight=DAL1947&fixtureFrom=150&pace=0.01&paceFrom=960&fps=hold";
const AIRCRAFT_LAYER = "en-route-aircraft";
const ALOFT = "journey-aloft";
/** The map's own lines for the way left, on the ground: hidden while the way is drawn in the air. */
const GROUND_LINES = ["journey-left", "journey-procedure", "journey-procedure-casing"];
/** A pixel of a frame this far (the most of R, G and B, 0 to 255) from the same pixel of the frame with the layer hidden, within NEAR_PX (CSS px) of one of the line's points, is the line drawn there. */
const DRAWN_DIFF = 40;
const NEAR_PX = 4;

/** Metres along [longitude, latitude] lines, on MapLibre's sphere. */
const METRES = `((pts) => {
  const R = 6371008.8;
  const rad = Math.PI / 180;
  let m = 0;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    const h = Math.sin(((b[1] - a[1]) * rad) / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(((b[0] - a[0]) * rad) / 2) ** 2;
    m += 2 * R * Math.asin(Math.sqrt(h));
  }
  return m;
})`;

/** The card's Landing line and text, and the way drawn in the air: its parts, length and straight way, statute miles. */
const SAMPLE = `(() => {
  const g = ${GLOBE};
  const m = g?.map;
  const layer = m?.getLayer(${JSON.stringify(ALOFT)})?.implementation ?? null;
  const way = layer?.way ?? null;
  const metres = ${METRES};
  const all = way ? [...way.climbOut, ...way.left, ...way.approach] : [];
  return {
    landing: document.querySelector(${JSON.stringify(LANDING)})?.textContent ?? null,
    card: document.querySelector(${JSON.stringify(FOLLOWED)})?.innerText.replace(/\\s+/g, " ") ?? "",
    // Read by its text, not as drawn: on a phone a 3D camera tucks the Sheet, the card's body out of sight.
    stage: document.querySelector(${JSON.stringify(FOLLOWED)})?.textContent.match(/Climbing|Cruising|Descending|Landing soon|Departing|Landed/)?.[0] ?? "",
    camera: g?.enRouteCamera ?? null,
    share: g?.enRoute.share ?? null,
    terrain: !!m?.getTerrain(),
    aloft: !!layer,
    drawn: layer?.drawnFrames ?? 0,
    parts: way ? { climbOut: way.climbOut.length, left: way.left.length, approach: way.approach.length } : null,
    wayMi: way ? (metres(way.climbOut) + metres(way.left) + metres(way.approach)) / 1609.344 : null,
    straightMi: all.length > 1 ? metres([all[0], all.at(-1)]) / 1609.344 : null,
    ground: m ? ${JSON.stringify(GROUND_LINES)}.map((id) => m.getLayoutProperty(id, "visibility") ?? "visible") : [],
  };
})()`;

/** Follows DAL1947 out of Atlanta on `query` until its card is cruising with a Landing line; `stuck` says why not. */
async function cruising(browser, base, viewport, query) {
  const page = await browser.newPage({ viewport, ...(viewport.width < 768 && { isMobile: true, hasTouch: true }) });
  const problems = [];
  page.on("pageerror", (e) => problems.push(`${e.name}: ${e.message} ${(e.stack ?? "").split(/\n/).slice(0, 3).join(" ")}`));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && problems.push(m.text()));
  await flatTerrain(page);
  await page.goto(`${base}${query}`);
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

/**
 * Whether the map draws the way left where the layer says it is: three frames in a row, the layer shown, hidden and
 * shown again, each read off the map's canvas as it is drawn (in its render event, before the page composites it)
 * with the points the layer reports for that same frame (screenPoints), those on the page and not under the Sheet or
 * the bars. A point is seen where both frames with the layer differ there from the one without: the line as the
 * reader sees it, after the terrain, the haze and the aircraft are drawn, whatever colour the haze leaves it far off.
 * Frames, not screenshots: the camera keeps easing after the aircraft, and a screenshot comes seconds after the
 * points are read. The page's screenshot is saved for the eye.
 */
async function lineOnScreen(page, path) {
  if (path) await page.screenshot({ path });
  return page.evaluate(`(async () => {
    const m = ${GLOBE}.map;
    const layer = m.getLayer(${JSON.stringify(ALOFT)})?.implementation;
    if (!layer) return { inFrame: 0, hits: 0, byPart: {} };
    const canvas = m.getCanvas();
    const box = canvas.getBoundingClientRect();
    const ratio = canvas.width / canvas.clientWidth;
    // The next frame as drawn, and the layer's points in it.
    const frame = (visibility) =>
      new Promise((done) => {
        m.once("render", () => {
          const copy = new OffscreenCanvas(canvas.width, canvas.height);
          const ctx = copy.getContext("2d");
          ctx.drawImage(canvas, 0, 0);
          const points = layer.screenPoints().filter((p) => document.elementFromPoint(p.x + box.left, p.y + box.top) === canvas);
          done({ image: ctx.getImageData(0, 0, canvas.width, canvas.height), points });
        });
        m.setLayoutProperty(${JSON.stringify(ALOFT)}, "visibility", visibility);
        m.triggerRepaint();
      });
    const on = await frame("visible");
    const off = await frame("none");
    const on2 = await frame("visible");
    const { width, height } = off.image;
    const radius = Math.round(${NEAR_PX} * ratio);
    const drawnAt = (shot, p) => {
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const [x, y] = [Math.round(p.x * ratio + dx), Math.round(p.y * ratio + dy)];
          if (x < 0 || y < 0 || x >= width || y >= height) continue;
          const k = (y * width + x) * 4;
          const d = Math.max(...[0, 1, 2].map((c) => Math.abs(shot.image.data[k + c] - off.image.data[k + c])));
          if (d > ${DRAWN_DIFF}) return true;
        }
      }
      return false;
    };
    // Each frame with the layer on its own points; the weaker of the two stands for both.
    const judge = (shot) => {
      const byPart = {};
      let hits = 0;
      for (const p of shot.points) {
        const hit = drawnAt(shot, p);
        byPart[p.part] ??= { of: 0, hits: 0 };
        byPart[p.part].of++;
        if (hit) {
          byPart[p.part].hits++;
          hits++;
        }
      }
      return { inFrame: shot.points.length, hits, byPart };
    };
    const [first, second] = [judge(on), judge(on2)];
    return first.hits / Math.max(1, first.inFrame) <= second.hits / Math.max(1, second.inFrame) ? { ...first, other: second.hits + "/" + second.inFrame } : { ...second, other: first.hits + "/" + first.inFrame };
  })()`);
}

/**
 * Waits until the camera stops easing toward its shot (EnRouteRig): its pitch, bearing and zoom the same over a
 * second, the aircraft creeping on at a hundredth of its pace moving it no more than that.
 */
async function cameraAtRest(page) {
  const pose = () => page.evaluate(`(() => { const m = ${GLOBE}.map; return [m.getPitch(), m.getBearing(), m.getZoom()]; })()`);
  let last = await pose();
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    const now = await pose();
    const turn = Math.abs(((now[1] - last[1] + 540) % 360) - 180);
    if (Math.abs(now[0] - last[0]) < 0.1 && turn < 0.1 && Math.abs(now[2] - last[2]) < 0.005) return true;
    last = now;
  }
  return false;
}

/** The Landing line on Map: what it says, how often it changes, and that the card says nothing else of the distance. */
async function mapChecks({ browser, base, check, shots, size, viewport }) {
  const phone = viewport.width < 768;
  const { page, problems, stuck } = await cruising(browser, base, viewport, MAP_QUERY);
  try {
    check(`path card ${size}: the flight reaches cruise with a Landing line on its card`, stuck === null, stuck ?? "");
    if (stuck) return;
    if (phone) await sheetTo(page, "half");
    const s = await page.evaluate(SAMPLE);
    check(`path card ${size}: the line says where it lands, the likely runway, about how long and how far`, LINE.test(s.landing ?? ""), s.landing ?? "none");
    check(`path card ${size}: the card says one distance to go: no straight "NM to go" beside the Landing line`, !/NM to go/.test(s.card) && /mi to go/.test(s.card), s.card.slice(0, 240));
    const changes = await changesOver(page, 8000);
    // It does change (the flight moves a mile in a few seconds of the recording), and never sooner than the second it is held for.
    check(`path card ${size}: the line changes, at most once a second`, changes.count >= 2 && changes.gap >= 950, `${changes.count} changes in 8 s, the closest ${changes.gap} ms apart`);
    await page.locator(LANDING).scrollIntoViewIfNeeded();
    check(`path card ${size}: the line shows on the card`, await page.locator(LANDING).isVisible());
    if (shots && phone) {
      // At Half the line can sit under the foot of the Sheet's body: the whole card, Full.
      await sheetTo(page, "full");
      await page.screenshot({ path: `${shots}/path-card-map-${size}-sheet-full.png` });
    }
    check(`path card ${size}: no console errors on Map`, problems.length === 0, problems.slice(0, 3).join(" | "));
  } finally {
    await page.close();
  }
}

/** Each camera while the flight is en route: the way drawn in the air, in the frame and seen, the ground lines hidden; Map puts them back. */
async function cameraChecks({ browser, base, check, shots, size, viewport }) {
  const { page, problems, stuck } = await cruising(browser, base, viewport, CAMERA_QUERY);
  try {
    check(`path card ${size}: the slowed flight reaches cruise for the cameras`, stuck === null, stuck ?? "");
    if (stuck) return;
    const group = page.getByRole("group", { name: "En-route camera" });
    for (const camera of ["Chase", "Cockpit", "Side", "Top", "Map"]) {
      const key = camera.toLowerCase();
      // Its button where the card shows it; on a phone a 3D camera tucks the Sheet, the switch with it: its key, as the button's shortcut says.
      const button = group.getByRole("button", { name: camera, exact: true });
      if (await button.isVisible()) await button.evaluate((el) => el.click());
      else await page.keyboard.press(String(["map", "chase", "cockpit", "side", "top"].indexOf(key) + 1));
      const before = (await page.evaluate(SAMPLE)).drawn;
      // Settled: the camera's share whole, every tile in, the way drawn a few frames since; on Map, the 3D view gone.
      const settled = await waitForTruthy(
        page,
        key === "map"
          ? `(() => { const g = ${GLOBE}; return !!g && g.enRouteCamera === "map" && !g.map.getTerrain() && !g.map.getLayer(${JSON.stringify(ALOFT)}); })()`
          : `(() => { const g = ${GLOBE}; const m = g && g.map; const l = m && m.getLayer(${JSON.stringify(ALOFT)}); return !!l && g.enRouteCamera === ${JSON.stringify(key)} && g.enRoute.share > 0.99 && m.areTilesLoaded() && !!m.getLayer(${JSON.stringify(AIRCRAFT_LAYER)}) && l.implementation.drawnFrames > ${before} + 3; })()`,
        180_000,
      ).then(
        () => true,
        () => false,
      );
      const still = key === "map" || (await cameraAtRest(page));
      await sleep(500);
      const s = await page.evaluate(SAMPLE);
      const path = shots ? `${shots}/path-card-${key}-${size}.png` : null;
      if (key === "map") {
        check(`path card ${size}: back on Map the way left is on the ground again, the layer in the air gone`, settled && s.ground.every((v) => v === "visible"), JSON.stringify({ settled, ground: s.ground, aloft: s.aloft }));
        if (path) await page.screenshot({ path });
        continue;
      }
      // Never proved after the fact: the flight must still be en route, the 3D camera whole, the estimate and the approach both drawn.
      const enRoute = settled && still && s.share > 0.99 && /Cruising|Descending/.test(s.stage) && !!s.parts && s.parts.left > 1 && s.parts.approach > 1;
      check(`path card ${size}: ${camera} is on, whole, while the flight is en route with the estimate and the approach ahead`, enRoute, JSON.stringify({ settled, still, share: s.share, parts: s.parts, stage: s.stage }));
      check(`path card ${size}: in ${camera} the map's lines on the ground give way to the line in the air`, s.ground.every((v) => v === "none") && s.aloft, JSON.stringify({ ground: s.ground, aloft: s.aloft }));
      const seen = await lineOnScreen(page, path);
      const left = seen.byPart.left ?? { of: 0, hits: 0 };
      check(
        `path card ${size}: in ${camera} the way left is in the frame and the map draws the line there`,
        seen.inFrame >= 3 && left.of >= 1 && seen.hits >= Math.max(2, Math.ceil(seen.inFrame * 0.3)) && left.hits >= 1,
        JSON.stringify(seen),
      );
      if (key === "chase") {
        // At a hundredth of the pace the flight moves a few hundred feet a second: the card's miles and the line drawn are one moment.
        const mi = Number((/([\d,]+) mi to go/.exec(s.landing ?? "")?.[1] ?? "NaN").replace(/,/g, ""));
        const dogleg = s.wayMi - s.straightMi;
        check(
          `path card ${size}: the card's miles are the length of the line drawn ahead (the estimate and the approach), not the straight way`,
          LINE.test(s.landing ?? "") && dogleg > 5 && Math.abs(mi - s.wayMi) <= 1.5,
          `${mi} mi on the card; the line ${s.wayMi?.toFixed(1)} mi, the straight way ${s.straightMi?.toFixed(1)} mi`,
        );
        const wide = await page.evaluate(`${GLOBE}.map.getPaintProperty("journey-flown", "line-width")`);
        check(`path card ${size}: in a 3D camera the way flown is drawn wider than on Map`, wide === 3.2, JSON.stringify(wide));
      }
    }
    check(`path card ${size}: no console errors in the cameras`, problems.length === 0, problems.slice(0, 3).join(" | "));
  } finally {
    await page.close();
  }
}

export async function pathCardChecks({ browser, base, check, shots = null }) {
  for (const [size, viewport] of [
    ["1440x900", { width: 1440, height: 900 }],
    ["375x812", { width: 375, height: 812 }],
  ]) {
    await mapChecks({ browser, base, check, shots, size, viewport });
    await cameraChecks({ browser, base, check, shots, size, viewport });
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
