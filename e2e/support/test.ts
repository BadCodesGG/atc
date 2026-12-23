import { test as base, expect } from "@playwright/test";
import { AppPage } from "./app";
import { older, PATCHED_CHROME } from "../../scripts/lib/chrome.mjs";
import { watchConsole } from "./console";
import { stubMap } from "./map-stubs";
import { stubWeather } from "./weather";
import { anyApi } from "./aircraft";
import { type Lane, laneOf, onGpu, onLiveFeed, SOFTWARE_RENDERER } from "./lanes";

/**
 * The suite's `test`: Playwright's, with
 *
 * - `lane`: which lane the spec runs in (sw, gpu, live), from the project.
 * - `app`: the page object (app.ts).
 * - `consoleProblems`: the page's console errors and warnings and uncaught errors (console.ts's allow-list);
 *   the test fails at its end when any came, unless it sets `cleanConsole: false` (test.use).
 * - `offlineMap`: on sw, the map's third-party hosts answered from map-stubs.ts (no network for tiles, glyphs or imagery).
 * - `upstreamRetry`: on the live feed (live, gpu-live), an `/api/*` read the server answers 502 or 503 (its upstream
 *   down for a moment) is asked again, up to UPSTREAM_TRIES times a few seconds apart, before the page sees it. The
 *   lanes have no Playwright retries, so any other failure is red at once.
 * - `offlineWeather`: on sw and gpu, every `/api/weather/<airport>` answered from weather.ts (a spec's own route on its page wins).
 * - before every test, the lane's own Chrome checked against the CVE-patched build; on gpu, a check that the page's WebGL renderer is the GPU's, not SwiftShader or another
 *   software one: a run that fell back to software would pass the 3D specs for the wrong reason.
 */
/** How many times an `/api/*` read is asked on the live feed while the server answers 502 or 503 (upstreamRetry). */
export const UPSTREAM_TRIES = 3;
/**
 * The pause before each repeat, ms: the server backs off a rate-limited upstream for 10 s or more (upstream.ts
 * BACKOFF_MIN_MS) and holds a failed flight lookup for 15 s (/api/flight), so the last try comes 16 s after the first,
 * when the server really asks again. Sooner, every try is given the same remembered failure.
 */
const UPSTREAM_PAUSE_MS = 8_000;

export const test = base.extend<{ lane: Lane; app: AppPage; consoleProblems: string[]; cleanConsole: boolean; offlineMap: void; offlineWeather: void; upstreamRetry: void; gpuRenderer: void }>({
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
  offlineWeather: [
    async ({ context, lane }, provide) => {
      // The airport's METAR comes through the page's own server from aviationweather.gov, which has no report for
      // some fields and drops out now and then: on sw and gpu it is answered from weather.ts for every page of the
      // context, so a run never hangs on it. The live lane keeps the real feed.
      if (!onLiveFeed(lane)) await stubWeather(context);
      await provide();
    },
    { auto: true },
  ],
  upstreamRetry: [
    async ({ context, lane }, provide, testInfo) => {
      // The plan's "retries for upstream 502/503" only: the read is repeated, not the test, so a regression still fails.
      if (onLiveFeed(lane)) {
        await context.route(anyApi, async (route) => {
          for (let tried = 1; ; tried++) {
            const res = await route.fetch({ maxRedirects: 0, timeout: 60_000 }).catch(() => null);
            if (!res) return route.abort().catch(() => {});
            if ((res.status() !== 502 && res.status() !== 503) || tried >= UPSTREAM_TRIES) return route.fulfill({ response: res }).catch(() => {});
            testInfo.annotations.push({ type: "upstream retry", description: `${res.status()} from ${new URL(route.request().url()).pathname}, try ${tried}` });
            // Measures time: the pause an upstream gets to come back before the read is asked again.
            await new Promise((done) => setTimeout(done, UPSTREAM_PAUSE_MS));
          }
        });
      }
      await provide();
    },
    { auto: true },
  ],
  gpuRenderer: [
    async ({ page, lane, browser }, provide) => {
      // The browser this lane really runs, not only global-setup's own launch, is no older than the CVE-patched build.
      expect(older(browser.version(), PATCHED_CHROME), `Chrome ${browser.version()} is older than ${PATCHED_CHROME}, the first build patched for CVE-2026-118306 et al: update Chrome`).toBe(false);
      if (onGpu(lane)) {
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
