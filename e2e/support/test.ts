import { test as base, expect } from "@playwright/test";
import { AppPage } from "./app";
import { watchConsole } from "./console";
import { type Lane, laneOf, SOFTWARE_RENDERER } from "./lanes";

/**
 * The suite's `test`: Playwright's, with
 *
 * - `lane`: which lane the spec runs in (sw, gpu, live), from the project.
 * - `app`: the page object (app.ts).
 * - `consoleProblems`: the page's console errors and warnings and uncaught errors (console.ts's allow-list);
 *   the test fails at its end when any came, unless it sets `cleanConsole: false` (test.use).
 * - on gpu, a check before the test that the page's WebGL renderer is the GPU's, not SwiftShader or another
 *   software one: a run that fell back to software would pass the 3D specs for the wrong reason.
 */
export const test = base.extend<{ lane: Lane; app: AppPage; consoleProblems: string[]; cleanConsole: boolean; gpuRenderer: void }>({
  cleanConsole: [true, { option: true }],
  lane: async ({}, provide, testInfo) => {
    await provide(laneOf(testInfo.project.name));
  },
  consoleProblems: async ({ page, cleanConsole }, provide) => {
    const problems = watchConsole(page);
    await provide(problems);
    if (cleanConsole) expect(problems, "the console stays clean").toEqual([]);
  },
  gpuRenderer: [
    async ({ page, lane }, provide) => {
      if (lane === "gpu") {
        await page.goto("about:blank");
        const renderer = await page.evaluate(() => {
          const gl = document.createElement("canvas").getContext("webgl2");
          if (!gl) return "no WebGL2";
          const info = gl.getExtension("WEBGL_debug_renderer_info");
          return String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
        });
        expect(renderer, `the gpu lane runs on the GPU, not ${renderer}`).not.toMatch(SOFTWARE_RENDERER);
        expect(renderer).not.toBe("no WebGL2");
      }
      await provide();
    },
    { auto: true },
  ],
  app: async ({ page, lane, consoleProblems }, provide) => {
    // Asked for only so the console is watched from before the page opens, for every test that drives the app.
    void consoleProblems;
    await provide(new AppPage(page, lane));
  },
});

export { expect };
