import { spawn } from "node:child_process";
import path from "node:path";
import { expect, test } from "./support/test";

/**
 * The 25 hand-rolled smoke scripts (scripts/smoke*.mjs), each run as one test until a journey builder ports it into a
 * spec of its own: a child process against this run's server (SMOKE_URL), its exit code the result and its
 * output attached. Porting changes the runner, not the coverage, so nothing is dropped meanwhile; delete a row
 * here in the commit that ports it. smoke.mjs runs its own checks only (SMOKE_OWN=1), as it otherwise runs every
 * suite below a second time; smoke-path-card.mjs, which smoke.mjs never ran, is here too.
 *
 * Each script launches its own Chrome (scripts/lib/chrome.mjs), so these run in the sw lane only and one at a
 * time (a file's tests run in order on one worker, and one red does not stop the rest). Tagged @legacy: `npm run test:e2e -- --grep-invert @legacy` leaves them out.
 */

const ROOT = path.join(__dirname, "..");

/** Each script, with the environment that runs what smoke.mjs runs of it, and the most it may take. */
const SMOKES: { script: string; env?: Record<string, string>; minutes: number }[] = [
  { script: "smoke.mjs", env: { SMOKE_OWN: "1" }, minutes: 30 },
  { script: "smoke-airport-pick.mjs", minutes: 10 },
  { script: "smoke-back.mjs", minutes: 20 },
  { script: "smoke-card-photo.mjs", minutes: 10 },
  { script: "smoke-en-route-cameras.mjs", minutes: 15 },
  { script: "smoke-en-route-chase.mjs", minutes: 10 },
  { script: "smoke-en-route-journey.mjs", minutes: 40 },
  { script: "smoke-fit.mjs", minutes: 30 },
  { script: "smoke-graphics.mjs", minutes: 20 },
  { script: "smoke-journey-live.mjs", minutes: 30 },
  { script: "smoke-journey-procedures.mjs", minutes: 40 },
  { script: "smoke-map-labels.mjs", minutes: 15 },
  { script: "smoke-map-select.mjs", minutes: 10 },
  { script: "smoke-my-location.mjs", minutes: 15 },
  { script: "smoke-path-card.mjs", minutes: 20 },
  { script: "smoke-phone.mjs", minutes: 30 },
  { script: "smoke-procedures.mjs", minutes: 10 },
  { script: "smoke-remote-flight.mjs", minutes: 10 },
  { script: "smoke-resume-follow.mjs", minutes: 15 },
  { script: "smoke-runway-visible.mjs", minutes: 10 },
  { script: "smoke-shared-tracker.mjs", minutes: 15 },
  { script: "smoke-sheet.mjs", minutes: 20 },
  { script: "smoke-title-row.mjs", minutes: 10 },
  { script: "smoke-tracker-motion.mjs", minutes: 10 },
  { script: "smoke-wide-column.mjs", minutes: 10 },
];

/** Runs `node scripts/<script>` against `base`; resolves with its exit code and everything it printed. */
function runSmoke(script: string, base: string, env: Record<string, string>): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, "scripts", script)], { cwd: ROOT, env: { ...process.env, ...env, SMOKE_URL: base }, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, output }));
  });
}

test.describe("legacy smokes @legacy", () => {
  // Each script owns its browser and its console checks; this test's own page is never opened.
  test.use({ cleanConsole: false });
  test.skip(({ lane }) => lane !== "sw", "the smokes launch their own SwiftShader Chrome: sw lane only");

  for (const { script, env = {}, minutes } of SMOKES) {
    test(script, async ({ baseURL }, testInfo) => {
      test.setTimeout(minutes * 60_000);
      const { code, output } = await runSmoke(script, baseURL!, env);
      await testInfo.attach(`${script}.log`, { body: output, contentType: "text/plain" });
      const failed = output.split("\n").filter((l) => l.startsWith("FAIL"));
      expect(code, `${script} exited ${code}${failed.length ? `:\n${failed.slice(0, 10).join("\n")}` : `\n${output.slice(-2000)}`}`).toBe(0);
    });
  }
});
