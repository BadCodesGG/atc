/**
 * Smoke check for the Resume (issue #24, CONTEXT.md): a flight followed on the World map in Chase, then the page
 * reloaded, follows it again in Chase with the Journey card; a share link made then, opened fresh in a browser of
 * its own, does the same; and a link whose flight is gone from the feed says so in the notice strip and opens on
 * the map where it was, following nothing.
 *
 * The flight's reads and its lookup are answered here, as scripts/smoke-en-route-chase.mjs does, and the terrain
 * tiles with a flat one. On its own, against a server already running:
 *
 *   SMOKE_URL=http://localhost:3142 node scripts/smoke-resume-follow.mjs
 */

import { launchChrome } from "./lib/chrome.mjs";
import { CALLSIGN, flatTerrain, HEX, STATE } from "./lib/en-route.mjs";
import { GLOBE, selectOnMap, sleep, waitForTruthy } from "./lib/page.mjs";

const GONE = "ZZZ9999";
const JOURNEY_CARD = "section[aria-label^='Followed flight']";

/** Answers the followed flight's hex reads (cruising west from `at()`) and its lookup (at `at()`, where the map draws it), and the terrain tiles. */
async function answerFlight(page, at) {
  await flatTerrain(page);
  const t0 = Date.now() / 1000;
  const where = () => ({ latitude: at().latitude, longitude: at().longitude - (Date.now() / 1000 - t0) * 0.0021 });
  await page.route(`**/api/hex/${HEX}`, (r) => {
    const now = Date.now() / 1000;
    const aircraft = { id: HEX, callsign: CALLSIGN, typeCode: "A320", military: false, ...where(), altitudeFt: 11000, onGround: false, groundSpeedKt: 420, trackDeg: 270, verticalRateFpm: 800 };
    return r.fulfill({ json: { hex: HEX, time: now, aircraft } });
  });
  // The lookup a Resume makes: where the flight is now, as the search's flight elsewhere has it (no route, so the journey stays on the map).
  await page.route(`**/api/flight/${CALLSIGN}`, (r) => r.fulfill({ json: { hex: HEX, callsign: CALLSIGN, registration: null, typeCode: "A320", ...at(), altitudeFt: 11000, groundSpeedKt: 420, route: null } }));
  await page.route(`**/api/flight/${GONE}`, (r) => r.fulfill({ status: 404, json: { error: "not airborne" } }));
}

function watch(page) {
  const problems = [];
  page.on("pageerror", (e) => problems.push(String(e)));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && problems.push(m.text()));
  return problems;
}

/** Whether the page follows the flight in `camera` with its Journey card up, within the time given. */
const resumedIn = (page, camera, timeout) =>
  waitForTruthy(page, `(() => { const s = ${STATE}; return !!s && s.camera === ${JSON.stringify(camera)} && !!document.querySelector(${JSON.stringify(JOURNEY_CARD)}); })()`, timeout).then(() => true, () => false);

export async function resumeFollowChecks({ browser, base, check }) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const problems = watch(page);
  // The lookup answers with where the fixture draws the flight: known only once the map draws it, so answered then.
  let at = { latitude: 33.7, longitude: -85.4 };
  await answerFlight(page, () => at);
  await page.goto(`${base}/?fixture=1&fps=hold#map=7/33.6/-84.4`);
  await page.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
  await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
  const drawn = await page.evaluate(`(() => { const g = ${GLOBE}; const f = g.drawn.find((x) => x.properties.id === ${JSON.stringify(HEX)}); return f && f.geometry.coordinates; })()`);
  if (drawn) at = { latitude: drawn[1], longitude: drawn[0] };
  await page.locator("section[aria-label^='Selected flight']").locator("visible=true").waitFor({ timeout: 15_000 });
  await page.getByRole("button", { name: "Follow this flight" }).locator("visible=true").first().click();
  const group = page.getByRole("group", { name: "En-route camera" });
  await group.waitFor({ timeout: 30_000 });
  await group.getByRole("button", { name: "Chase", exact: true }).click();
  const chased = await resumedIn(page, "chase", 30_000);
  check("resume: a flight followed on the map goes into Chase", chased, JSON.stringify({ ...(await page.evaluate(STATE)), credit: undefined }));
  // The address is written at most every ADDRESS_MS.
  await sleep(2_500);
  const address = new URL(await page.evaluate(() => window.location.href));
  const pitch = Number(address.hash.split("/")[4] ?? 0);
  check("resume: the address names the followed flight and its camera, with the Journey's flat shot (pitch at most 78)", address.searchParams.get("flight") === CALLSIGN && address.searchParams.get("follow") === "chase" && /^#map=/.test(address.hash) && pitch <= 78, address.href);

  await page.reload();
  await page.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
  const reloaded = await resumedIn(page, "chase", 90_000);
  const afterReload = await page.evaluate(STATE);
  check("resume: a reload follows the flight again, in Chase, with the Journey card", reloaded && afterReload?.pressed === "Chase", JSON.stringify({ ...afterReload, credit: undefined }));
  check("resume: the card is the followed flight's", (await page.locator(JOURNEY_CARD).getAttribute("aria-label").catch(() => "")).includes(CALLSIGN), await page.locator(JOURNEY_CARD).getAttribute("aria-label").catch(() => "none"));

  await page.getByRole("button", { name: "Share this view" }).click();
  const link = await page.locator("section[aria-label='Share this view']").getByLabel("Link to this view").inputValue({ timeout: 10_000 }).catch(() => null);
  await page.keyboard.press("Escape");
  const shared = link ? new URL(link) : null;
  check("resume: the share link carries the followed flight and its camera", !!shared && shared.searchParams.get("flight") === CALLSIGN && shared.searchParams.get("follow") === "chase" && /^#map=/.test(shared.hash), link ?? "no link");
  check("resume: console stays clean through the follow and the reload", problems.length === 0, problems.slice(0, 3).join(" | "));
  await context.close();

  if (link) {
    // Fresh: a browser context of its own, as a reader the link was sent to.
    const fresh = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const reader = await fresh.newPage();
    const readerProblems = watch(reader);
    await answerFlight(reader, () => at);
    await reader.goto(link);
    await reader.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
    const opened = await resumedIn(reader, "chase", 90_000);
    const state = await reader.evaluate(STATE);
    check("resume: the share link, opened fresh, follows the flight in Chase with the Journey card", opened && state?.pressed === "Chase", JSON.stringify({ ...state, credit: undefined }));
    check("resume: console stays clean opening the share link", readerProblems.length === 0, readerProblems.slice(0, 3).join(" | "));
    await fresh.close();
  }

  const goneContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const gone = await goneContext.newPage();
  const goneProblems = watch(gone);
  await answerFlight(gone, () => at);
  await gone.goto(`${base}/?fixture=1&fps=hold&flight=${GONE}&follow=chase#map=9/33.7/-85.4`);
  await gone.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
  const notice = await gone.locator("[data-notice]").filter({ hasText: "no longer on the feed" }).innerText({ timeout: 30_000 }).catch(() => "");
  check("resume: a followed flight gone from the feed is said so in the notice strip", notice.includes(GONE) && notice.includes("no longer on the feed"), notice || "no notice");
  await sleep(2_500);
  const goneState = await gone.evaluate(STATE);
  const goneAddress = new URL(await gone.evaluate(() => window.location.href));
  const centre = await gone.evaluate(`(() => { const c = ${GLOBE}.map.getCenter(); return [c.lat, c.lng]; })()`);
  check(
    "resume: it opens on the map where the flight was, following nothing, and the address lets go of the follow",
    goneState?.camera === "map" && (await gone.locator(JOURNEY_CARD).count()) === 0 && Math.abs(centre[0] - 33.7) < 0.05 && Math.abs(centre[1] + 85.4) < 0.05 && !goneAddress.searchParams.has("follow") && !goneAddress.searchParams.has("flight"),
    JSON.stringify({ camera: goneState?.camera, centre, address: goneAddress.href }),
  );
  check("resume: console stays clean for a flight gone", goneProblems.length === 0, goneProblems.slice(0, 3).join(" | "));
  await goneContext.close();
}

// On its own: against a server already running.
if (process.argv[1] && process.argv[1].endsWith("smoke-resume-follow.mjs")) {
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
    await resumeFollowChecks({ browser, base: process.env.SMOKE_URL ?? "http://localhost:3142", check });
  } catch (error) {
    check("resume run completed", false, String(error));
  } finally {
    await browser.close();
  }
  console.log(`\n${results.length - failures}/${results.length} checks passed`);
  process.exit(failures ? 1 : 0);
}
