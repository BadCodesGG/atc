import type { Page, TestInfo } from "@playwright/test";
import { sheetTo } from "../../scripts/lib/sheet.mjs";
import { type AppPage, poll, textNow } from "../support/app";
import { flownLineWidth, mapPose, pathCameraSettled, pathSample, wayAloftOnScreen } from "../support/fiber";
import { flatTerrainTiles } from "../support/stubs";
import { expect, test } from "../support/test";
import { type Camera, KEY, LABEL } from "./en-route-camera-framing";

/**
 * Ported from scripts/smoke-path-card.mjs: the Journey card's Landing line (CONTEXT.md) and the way left in every
 * camera, on the recorded Atlanta to Charlotte flight (`fixture=journey`), followed out of Atlanta, at 1440x900 and
 * 375x812 (a phone: isMobile, touch).
 *
 * - On Map, at cruise: the card says where it is landing, the likely runway, about how long and how far along the line
 *   the map draws ahead of it; the line changes at most about once a second; the card gives no straight "NM to go"
 *   beside it.
 * - In Chase, Cockpit, Side and Top, each while the flight is en route: the way left is drawn in the air
 *   (way-aloft-layer.ts) in place of the map's lines on the ground, its points are in the frame, and the map's frame
 *   changes at them when that layer alone is hidden; the card's miles are the length of that line, not the straight
 *   way. Back on Map the ground lines return.
 *
 * The cameras run on a page that reaches cruise at the recording's full pace and then plays it a hundred times slower
 * (`pace=0.01&paceFrom=960`), so software GL has time to settle each camera long before Charlotte. Every check of the
 * script is here under its name; the camera checks run per camera, as the script's loop did. The screenshots the
 * script wrote to SMOKE_SHOTS are attached to the test instead. The console checks keep the script's exception for
 * "Failed to load resource" and count warnings too (support/console.ts), so the fixture's own check is off here.
 */

const LINE = /^Landing CLT, likely runway \w+, about \d+ (min|hr( \d+ min)?), [\d,]+ mi to go$/;
const FOLLOWED = "section[aria-label^='Followed flight']";
const LANDING = `${FOLLOWED} [data-landing]`;
/** How far under the second two of the line's changes may be seen: a slow frame's delay to React's commit, not a shorter hold. */
const COMMIT_SLACK_MS = 200;
/** How long the page holds the line before working it out again (LANDING_HOLD_MS, src/lib/journey-follow.ts). */
const HELD_MS = 1000;
/** How long the line's changes are watched. */
const WATCH_MS = 8000;
/** The recording at a quarter of its pace: the Landing line changes every second or so at cruise. */
const MAP_QUERY = "fixture=journey&flight=DAL1947&fixtureFrom=150&pace=0.25";
/** At full pace to cruise (recorded second 960), then a hundred times slower: about 15 minutes of wall time en route. */
const CAMERA_QUERY = "fixture=journey&flight=DAL1947&fixtureFrom=150&pace=0.01&paceFrom=960";
const SIZES = [
  { size: "1440x900", viewport: { width: 1440, height: 900 }, phone: false },
  { size: "375x812", viewport: { width: 375, height: 812 }, phone: true },
] as const;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const counted = (problems: string[]) => problems.filter((p) => !/Failed to load resource/.test(p));

/** Follows DAL1947 out of Atlanta on `query` until its card is cruising with a Landing line; returns why not, or null. */
async function cruising(app: AppPage, query: string): Promise<string | null> {
  const page = app.page;
  await flatTerrainTiles(page);
  await app.open(query);
  const card = page.locator("section[aria-label^='Selected flight']");
  await expect(card.locator("h2").first(), "the recorded flight's card opens").toHaveText("DAL1947", { timeout: 120_000 });
  await card.filter({ hasText: "Departing" }).first().waitFor({ timeout: 120_000 }).catch(() => {});
  const follow = card.getByRole("button", { name: "Follow this flight" }).last();
  let started = false;
  for (let attempt = 1; attempt <= 3 && !started; attempt++) {
    if ((await follow.getAttribute("aria-pressed")) === "true") await follow.click();
    await follow.click();
    started = await page
      .locator("[data-journey]")
      .first()
      .waitFor({ state: "attached", timeout: 30_000 })
      .then(
        () => true,
        () => false,
      );
  }
  if (!started) return "Follow was pressed three times and no journey started";
  // Read by its text, not as drawn: on a phone the Sheet may stand tucked, the card's body out of sight.
  const there = await poll(
    async () => /Cruising/.test((await textNow(page.locator(FOLLOWED))) ?? "") && (await page.locator(LANDING).count()) > 0,
    (ok) => ok,
    { timeout: 900_000, every: 200, what: "cruising with a Landing line" },
  ).then(
    () => true,
    () => false,
  );
  return there ? null : `never cruising with a Landing line: ${(await pathSample(page)).card.slice(0, 200)}`;
}

/** When the Landing line's text changed over `ms`, watched in the page: how many times, and the shortest gap between two, ms. */
async function changesOver(page: Page, ms: number): Promise<{ count: number; gap: number }> {
  await page.evaluate((landing) => {
    const at: number[] = [];
    (window as unknown as { __landingChanges: number[] }).__landingChanges = at;
    // The records of one commit come together: a change is one group of them.
    new MutationObserver(() => {
      const now = performance.now();
      if (!at.length || now - at[at.length - 1] > 50) at.push(now);
    }).observe(document.querySelector(landing)!, { characterData: true, childList: true, subtree: true });
  }, LANDING);
  // Measures time: the Landing line's changes are counted over `ms`.
  await sleep(ms);
  const at = await page.evaluate(() => (window as unknown as { __landingChanges: number[] }).__landingChanges);
  return { count: at.length, gap: Math.round(Math.min(...at.slice(1).map((t, i) => t - at[i]))) };
}

/** Waits until the camera stops easing toward its shot: its pitch, bearing and zoom the same over a second, at most 60 s. */
async function cameraAtRest(page: Page): Promise<boolean> {
  let last = await mapPose(page);
  return poll(
    async () => {
      const now = await mapPose(page);
      const turn = Math.abs(((now[1] - last[1] + 540) % 360) - 180);
      const still = Math.abs(now[0] - last[0]) < 0.1 && turn < 0.1 && Math.abs(now[2] - last[2]) < 0.005;
      last = now;
      return still;
    },
    (still) => still,
    { timeout: 60_000, every: 1_000, what: "the camera to stop easing" },
  ).catch(() => false);
}

const shoot = async (page: Page, testInfo: TestInfo, name: string) => testInfo.attach(name, { body: await page.screenshot(), contentType: "image/png" });

for (const { size, viewport, phone } of SIZES) {
  test.describe(`the Journey card's Landing line on Map, ${size} @gpu`, () => {
    test.use({ cleanConsole: false, viewport, ...(phone && { isMobile: true, hasTouch: true }) });

    test(`${size}: at cruise the line says where, which runway, how long and how far, changes at most once a second, and is the card's one distance`, async ({ app, page, consoleProblems }, testInfo) => {
      test.setTimeout(20 * 60_000);
      const stuck = await cruising(app, MAP_QUERY);
      expect(stuck, `path card ${size}: the flight reaches cruise with a Landing line on its card`).toBeNull();
      if (phone) await sheetTo(page, "half");
      const s = await pathSample(page);
      expect.soft(s.landing ?? "none", `path card ${size}: the line says where it lands, the likely runway, about how long and how far`).toMatch(LINE);
      expect.soft({ nm: /NM to go/.test(s.card), mi: /mi to go/.test(s.card) }, `path card ${size}: the card says one distance to go: no straight "NM to go" beside the Landing line (${s.card.slice(0, 240)})`).toEqual({ nm: false, mi: true });
      const changes = await changesOver(page, WATCH_MS);
      // It does change (the flight moves a mile in a few seconds of the recording), and never sooner than the second it is
      // held for. The page works the line out again at most once a second (Held, read every 250 ms), but the observer sees
      // it at React's commit, which a slow frame on a loaded machine can put back: so no more changes than 8 s of seconds
      // allow, and none closer than COMMIT_SLACK_MS under the second, which still fails a line redone at every read.
      const seen = `${changes.count} changes in ${WATCH_MS / 1000} s, the closest ${changes.gap} ms apart`;
      expect.soft(changes.count, `path card ${size}: the line changes (${seen})`).toBeGreaterThanOrEqual(2);
      expect.soft(changes.count, `path card ${size}: the line changes no more often than once a second allows (${seen})`).toBeLessThanOrEqual(Math.floor(WATCH_MS / HELD_MS) + 1);
      expect.soft(changes.gap, `path card ${size}: no two changes closer than the second it is held for, less a slow commit (${seen})`).toBeGreaterThanOrEqual(HELD_MS - COMMIT_SLACK_MS);
      await page.locator(LANDING).scrollIntoViewIfNeeded();
      await expect.soft(page.locator(LANDING), `path card ${size}: the line shows on the card`).toBeVisible({ timeout: 1_000 });
      if (phone) {
        // At Half the line can sit under the foot of the Sheet's body: the whole card, Full.
        await sheetTo(page, "full");
        await shoot(page, testInfo, `path-card-map-${size}-sheet-full`);
      }
      expect.soft(counted(consoleProblems), `path card ${size}: no console errors on Map`).toEqual([]);
    });
  });

  test.describe(`the way left in every En-route camera, ${size} @gpu`, () => {
    test.use({ cleanConsole: false, viewport, ...(phone && { isMobile: true, hasTouch: true }) });

    test(`${size}: in Chase, Cockpit, Side and Top the way is drawn in the air and seen there, the card's miles its length; Map puts the ground lines back`, async ({ app, page, consoleProblems }, testInfo) => {
      test.setTimeout(35 * 60_000);
      const stuck = await cruising(app, CAMERA_QUERY);
      expect(stuck, `path card ${size}: the slowed flight reaches cruise for the cameras`).toBeNull();
      const group = page.getByRole("group", { name: "En-route camera" });
      for (const camera of ["chase", "cockpit", "side", "top", "map"] as const satisfies readonly Camera[]) {
        const name = LABEL[camera];
        // Its button where the card shows it; on a phone a 3D camera tucks the Sheet, the switch with it: its key, as the button's shortcut says.
        const button = group.getByRole("button", { name, exact: true });
        if (await button.isVisible()) await button.evaluate((el) => (el as HTMLElement).click());
        else await page.keyboard.press(KEY[camera]);
        const before = (await pathSample(page)).drawn;
        // Settled: the camera's share whole, every tile in, the way drawn a few frames since; on Map, the 3D view gone.
        const settled = await poll(() => pathCameraSettled(page, camera, before), (ok) => ok, { timeout: 180_000, every: 200, what: `${name} settled` }).then(
          () => true,
          () => false,
        );
        const still = camera === "map" || (await cameraAtRest(page));
        // Read from a frame drawn after the camera came to rest; on Map the layer in the air, which counts them, is gone.
        const restDrawn = (await pathSample(page)).drawn;
        const s = camera === "map" ? await pathSample(page) : await poll(() => pathSample(page), (p) => p.drawn > restDrawn, { timeout: 10_000, every: 200, what: `${name}: a frame drawn at rest` }).catch(() => pathSample(page));
        if (camera === "map") {
          expect
            .soft({ settled, ground: s.ground }, `path card ${size}: back on Map the way left is on the ground again, the layer in the air gone (${JSON.stringify({ aloft: s.aloft })})`)
            .toEqual({ settled: true, ground: ["visible", "visible", "visible"] });
          await shoot(page, testInfo, `path-card-map-${size}`);
          continue;
        }
        // Never proved after the fact: the flight must still be en route, the 3D camera whole, the estimate and the approach both drawn.
        const enRoute = settled && still && (s.share ?? 0) > 0.99 && /Cruising|Descending/.test(s.stage) && !!s.parts && s.parts.left > 1 && s.parts.approach > 1;
        expect.soft(enRoute, `path card ${size}: ${name} is on, whole, while the flight is en route with the estimate and the approach ahead (${JSON.stringify({ settled, still, share: s.share, parts: s.parts, stage: s.stage })})`).toBe(true);
        expect
          .soft({ ground: s.ground, aloft: s.aloft }, `path card ${size}: in ${name} the map's lines on the ground give way to the line in the air`)
          .toEqual({ ground: ["none", "none", "none"], aloft: true });
        await shoot(page, testInfo, `path-card-${camera}-${size}`);
        const seen = await wayAloftOnScreen(page);
        const left = seen.byPart.left ?? { of: 0, hits: 0 };
        expect
          .soft(seen.inFrame >= 3 && left.of >= 1 && seen.hits >= Math.max(2, Math.ceil(seen.inFrame * 0.3)) && left.hits >= 1, `path card ${size}: in ${name} the way left is in the frame and the map draws the line there (${JSON.stringify(seen)})`)
          .toBe(true);
        if (camera === "chase") {
          // At a hundredth of the pace the flight moves a few hundred feet a second: the card's miles and the line drawn are one moment.
          const mi = Number((/([\d,]+) mi to go/.exec(s.landing ?? "")?.[1] ?? "NaN").replace(/,/g, ""));
          const dogleg = (s.wayMi ?? NaN) - (s.straightMi ?? NaN);
          expect
            .soft(
              LINE.test(s.landing ?? "") && dogleg > 5 && Math.abs(mi - (s.wayMi ?? NaN)) <= 1.5,
              `path card ${size}: the card's miles are the length of the line drawn ahead (the estimate and the approach), not the straight way (${mi} mi on the card; the line ${s.wayMi?.toFixed(1)} mi, the straight way ${s.straightMi?.toFixed(1)} mi)`,
            )
            .toBe(true);
          expect.soft(await flownLineWidth(page), `path card ${size}: in a 3D camera the way flown is drawn wider than on Map`).toBe(3.2);
        }
      }
      expect.soft(counted(consoleProblems), `path card ${size}: no console errors in the cameras`).toEqual([]);
    });
  });
}
