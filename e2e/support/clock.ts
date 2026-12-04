import type { Page } from "@playwright/test";

/**
 * Clock control. Two ways, for two needs:
 *
 * - shiftWallClock: the page's Date reads `at` (an ISO time) from when it loads and keeps running from there.
 *   Only Date moves; requestAnimationFrame, performance.now and the timers stay real, so the map and the
 *   Diorama animate as ever. For what reads the wall clock: the TimeBar's clock, its zone (GMT is Europe/London's
 *   only in winter), a midnight.
 * - Playwright's own page.clock (install, runFor, pauseAt): fakes the timers as well, for a spec that steps
 *   time by hand. It also fakes requestAnimationFrame, so the map draws only as the spec runs the clock.
 *
 * Pair either with the context's `timezoneId` (test.use) for the zone the device is in.
 */
export async function shiftWallClock(page: Page, at: string): Promise<void> {
  const target = Date.parse(at);
  if (!Number.isFinite(target)) throw new Error(`shiftWallClock: not a time: ${at}`);
  await page.addInitScript((target: number) => {
    const RealDate = Date;
    const offset = target - RealDate.now();
    class ShiftedDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) super(RealDate.now() + offset);
        else super(...(args as [string | number | Date]));
      }
      static now(): number {
        return RealDate.now() + offset;
      }
    }
    window.Date = ShiftedDate as DateConstructor;
  }, target);
}
