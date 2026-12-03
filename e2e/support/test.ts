import { test as base, expect } from "@playwright/test";
import { AppPage } from "./app";
import { older, PATCHED_CHROME } from "../../scripts/lib/chrome.mjs";
import { watchConsole } from "./console";
import { stubMap } from "./map-stubs";
import { type Lane, laneOf, SOFTWARE_RENDERER } from "./lanes";

/**
 * The suite's `test`: Playwright's, with
 *
 * - `lane`: which lane the spec runs in (sw, gpu, live), from the project.
 * - `app`: the page object (app.ts).
 * - `consoleProblems`: the page's console errors and warnings and uncaught errors (console.ts's allow-list);
 *   the test fails at its end when any came, unless it sets `cleanConsole: false` (test.use).
 * - `offlineMap`: on sw, the map's third-party hosts answered from map-stubs.ts (no network for tiles, glyphs or imagery).
 * - before every test, the lane's own Chrome checked against the CVE-patched build; on gpu, a check that the page's WebGL renderer is the GPU's, not SwiftShader or another
 *   software one: a run that fell back to software would pass the 3D specs for the wrong reason.
 */
export const test = base.extend<{ lane: Lane; app: AppPage; consoleProblems: string[]; cleanConsole: boolean; offlineMap: void; gpuRenderer: void }>({
  cleanConsole: [true, { option: true }],
  lane: async ({}, provide, testInfo) => {
    await provide(laneOf(testInfo.project.name));
  },
  consoleProblems: async ({ page, cleanConsole }, provide) => {
    const problems = watchConsole(page);
    await provide(problems);
    if (cleanConsole) expect(problems, "the console stays clean").toEqual([]);
  },
  offlineMap: [
    async ({ context, lane }, provide) => {
      // The sw lane is deterministic: the map's third-party hosts (OpenFreeMap's tiles and glyphs, the USGS
      // imagery, the terrain) are answered from map-stubs.ts for every page of the test's context, so a host that
      // drops a connection never reddens a run. The live lane, and the gpu lane's real drawing, keep the real hosts.
      if (lane === "sw") await stubMap(context);
      await provide();
    },
    { auto: true },
  ],
  gpuRenderer: [
    async ({ page, lane, browser }, provide) => {
      // The browser this lane really runs, not only global-setup's own launch, is no older than the CVE-patched build.
      expect(older(browser.version(), PATCHED_CHROME), `Chrome ${browser.version()} is older than ${PATCHED_CHROME}, the first build patched for CVE-2026-118306 et al: update Chrome`).toBe(false);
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
