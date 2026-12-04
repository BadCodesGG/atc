import { defineConfig } from "@playwright/test";
import { GPU_ARGS, SWIFTSHADER_ARGS } from "./e2e/support/lanes";

/**
 * The end-to-end suite (e2e/README.md): three lanes over one production build.
 *
 * - sw: headless Chrome on SwiftShader, on fixtures and stubs. Deterministic; every spec not tagged
 *   `@gpu-only` or `@live` runs here.
 * - gpu: headed Chrome on this PC's GPU (visible windows), no `fps=hold`, motion on. Runs specs tagged
 *   `@gpu` (also run on sw) or `@gpu-only`; one worker (npm run test:e2e:gpu).
 * - live: headless Chrome on the real feed, no fixture, invariant assertions only. No test retries: a read the
 *   server answers 502/503 is asked again instead (test.ts upstreamRetry). Runs specs tagged `@live`.
 * - gpu-live: headed Chrome on this PC's GPU, on the real feed, no `fps=hold`, the same read retry. Runs specs
 *   tagged `@gpu-live` (npm run test:e2e:gpu-live).
 *
 * The server is `next start` on a build made beforehand (npm run build), on E2E_PORT (3417: unusual, so it
 * never attaches to another checkout's server). E2E_BASE_URL points the suite at a server already running
 * instead, with no webServer at all: how the gate specs are proved red on an older build.
 */

const PORT = Number(process.env.E2E_PORT ?? 3417);
const BASE_URL = process.env.E2E_BASE_URL ?? `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results",
  globalSetup: "./e2e/support/global-setup.ts",
  // A software GPU draws a 3D camera at a few frames a second, and a journey plays for minutes.
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  forbidOnly: true,
  workers: Number(process.env.E2E_WORKERS ?? 2),
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    baseURL: BASE_URL,
    channel: "chrome",
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: `node node_modules/next/dist/bin/next start -p ${PORT}`,
        url: BASE_URL,
        reuseExistingServer: false,
        timeout: 120_000,
        stdout: "ignore",
        stderr: "pipe",
      },
  projects: [
    {
      name: "sw",
      grepInvert: /@gpu-only|@live|@gpu-live/,
      use: { headless: true, launchOptions: { args: SWIFTSHADER_ARGS } },
    },
    {
      name: "gpu",
      grep: /@gpu(?!-live)/,
      use: { headless: false, reducedMotion: "no-preference", launchOptions: { args: GPU_ARGS } },
    },
    {
      name: "live",
      grep: /@live/,
      retries: 0,
      use: { headless: true, launchOptions: { args: SWIFTSHADER_ARGS } },
    },
    {
      name: "gpu-live",
      grep: /@gpu-live/,
      retries: 0,
      use: { headless: false, reducedMotion: "no-preference", launchOptions: { args: GPU_ARGS } },
    },
  ],
});
