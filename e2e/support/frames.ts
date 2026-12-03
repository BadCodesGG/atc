import type { Page } from "@playwright/test";

/**
 * The frame rate, driven: the En-route view's slow-frame fallback (FrameWatch, en-route-journey.ts) counts the
 * map's requestAnimationFrame callbacks a second and sends a 3D camera back to Map once they stay under
 * SLOW_FPS (20) for SLOW_FOR_S (3 s). Throttling requestAnimationFrame to `fps` makes any lane that slow, so
 * the fallback can be driven on a fast GPU too; its inverse is the gpu lane with nothing injected, where a
 * 3D camera must stay 3D (expectStays3D in app.ts). On sw, SwiftShader is already slow: a spec there that
 * wants the fallback opens the page without `fps=hold` (AppPage.open's `hold: false`).
 *
 * Called before the page loads (an init script). Callbacks keep their real timestamps; only fewer frames come.
 */
export async function throttleFrames(page: Page, fps: number): Promise<void> {
  await page.addInitScript((fps: number) => {
    const raf = window.requestAnimationFrame.bind(window);
    const caf = window.cancelAnimationFrame.bind(window);
    const gap = 1000 / fps;
    let queue = new Map<number, FrameRequestCallback>();
    let next = 1;
    let last = -Infinity;
    let pending = 0;
    const flush = (t: number) => {
      pending = 0;
      if (t - last < gap) {
        pending = raf(flush);
        return;
      }
      last = t;
      const run = queue;
      queue = new Map();
      for (const cb of run.values()) cb(t);
    };
    window.requestAnimationFrame = (cb: FrameRequestCallback) => {
      const id = next++;
      queue.set(id, cb);
      if (!pending) pending = raf(flush);
      return id;
    };
    window.cancelAnimationFrame = (id: number) => {
      queue.delete(id);
      if (!queue.size && pending) {
        caf(pending);
        pending = 0;
      }
    };
  }, fps);
}
