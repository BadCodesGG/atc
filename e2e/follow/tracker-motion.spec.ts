import { poll } from "../support/app";
import { clearMotionFrames, hookTrackerMotion, motionDrawn, type MotionFrame, motionFrames } from "../support/fiber";
import { expect, test } from "../support/test";

/**
 * Ported from scripts/smoke-tracker-motion.mjs: the Tracker's motion rules (#19) in the running page. Every
 * aircraft the Diorama draws moves on each frame without stepping back along its track and without a jump of
 * more than about a second of its own speed, while the feed is read. It plays `?fixture=journey` (Atlanta, read
 * every 5 s through the same code as the live feed) and records what the page's frames ask of the airport's
 * tracker (hookTrackerMotion, support/fiber.ts).
 */

/**
 * The same figures as src/lib/tracker.ts (KNOTS, STOPPED_KT, CORRECTION_SNAP, STEP_FLOOR, MAX_FRAME_GAP):
 * change them together.
 */
const KNOTS = 1852 / 3600;
const AT_REST_KT = 1;
const SNAP_M = 1500;
const STEP_FLOOR_M = 5;
/** Frames further apart on the picture's clock than this are not one motion (the recording's warp). */
const MAX_FRAME_GAP = 1;
/** How long the frames are recorded, ms: a sampling window, not a wait for a state. */
const WATCH_MS = 25_000;
/** A move held exactly square to its way can read a fraction of a millimetre back once in the airport's metres. */
const SLACK_M = 1e-3;

/** The same rules as the Tracker's replay test (src/lib/tracker.test.ts), over the frames the page drew. */
function violations(frames: MotionFrame[]): { out: string[]; moves: number } {
  const out: string[] = [];
  const last = new Map<string, [number, number]>();
  let moves = 0;
  for (let i = 1; i < frames.length; i++) {
    const dt = frames[i].time - frames[i - 1].time;
    const before = new Map(frames[i - 1].aircraft.map((a) => [a[0], a]));
    for (const [id, x, y] of frames[i].aircraft) {
      const b = before.get(id);
      if (!b || dt <= 0 || dt > MAX_FRAME_GAP) {
        last.delete(id);
        continue;
      }
      const [, bx, by, gs, onGround, headingKnown, headingDeg] = b;
      const [dx, dy] = [x - bx, y - by];
      const step = Math.hypot(dx, dy);
      moves++;
      const atRest = gs !== null && gs < AT_REST_KT;
      const bound = Math.max((gs ?? 0) * KNOTS, STEP_FLOOR_M) + SLACK_M;
      const snapped = step > SNAP_M;
      if (step > bound && !snapped) out.push(`${id} stepped ${step.toFixed(1)} m (bound ${bound.toFixed(1)} m)`);
      if (!atRest && !snapped) {
        const u = last.get(id);
        if (u && dx * u[0] + dy * u[1] < -SLACK_M) out.push(`${id} moved ${(-(dx * u[0] + dy * u[1])).toFixed(3)} m back on its last move`);
        if (!onGround && headingKnown) {
          const along = dx * Math.sin((headingDeg * Math.PI) / 180) + dy * Math.cos((headingDeg * Math.PI) / 180);
          if (along < -SLACK_M) out.push(`${id} flew ${(-along).toFixed(3)} m back along its track`);
        }
      }
      if (snapped || step <= 1e-3) last.delete(id);
      else last.set(id, [dx / step, dy / step]);
    }
  }
  return { out, moves };
}

test.describe("the Tracker's motion in the running page", () => {
  test("no drawn aircraft steps back along its track, or more than a second of its speed in a frame", async ({ app, page }) => {
    test.setTimeout(5 * 60_000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await app.open("fixture=journey&airport=atl");
    await poll(() => hookTrackerMotion(page), (hooked) => hooked, { timeout: 60_000, what: "the airport's tracker to be found and hooked" });
    await poll(() => motionDrawn(page), (drawn) => drawn, { timeout: 60_000, what: "the first reads drawn" });
    await clearMotionFrames(page);
    // Measures time: the frames drawn over WATCH_MS are what the test judges.
    await page.waitForTimeout(WATCH_MS);
    const frames = await motionFrames(page);
    const span = frames.length > 1 ? frames.at(-1)!.time - frames[0].time : 0;
    const { out, moves } = violations(frames);
    expect.soft(frames.length, `frames drawn over ${span.toFixed(1)} s of feed time (${moves} aircraft moves)`).toBeGreaterThan(200);
    expect.soft(span, "feed time watched, s, with reads arriving").toBeGreaterThan(10);
    expect(out.slice(0, 10), "no step back and no jump past a second of its own speed").toEqual([]);
  });
});
