/**
 * End-to-end smoke runner: boots the production build and runs the chrome sub-suites kept in scripts/lib/legacy in
 * one browser. Every check is a Playwright spec now: the page, theme, layout and graphics checks that used to live
 * here in e2e/airport, the follow suites in e2e/follow and these chrome suites in e2e/chrome.
 *
 *   npm run build && npm run test:smoke        starts `next start` on SMOKE_PORT (3119) and stops it after
 *   SMOKE_URL=http://localhost:3109 npm run test:smoke    uses a server already running
 *
 * Every suite runs and a failed check does not stop the run; the pass count is printed at the end and the
 * process exits 1 if any check failed (or the run itself broke).
 */

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchChrome } from "./lib/chrome.mjs";
import { myLocationChecks } from "./lib/legacy/my-location.mjs";
import { phoneChecks } from "./lib/legacy/phone.mjs";
import { titleRowChecks, titleRowPointerChecks } from "./lib/legacy/title-row.mjs";
import { wideColumnChecks } from "./lib/legacy/wide-column.mjs";
import { backChecks } from "./lib/legacy/back.mjs";
import { sheetChecks } from "./lib/legacy/sheet.mjs";
import { fitChecks, tallDockedChecks } from "./lib/legacy/fit.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.SMOKE_PORT ?? 3119);
const BASE = process.env.SMOKE_URL ?? `http://localhost:${PORT}`;

let failures = 0;
const results = [];
function check(name, ok, detail = "") {
  results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  console.log(results.at(-1));
  if (!ok) failures++;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(url, ms = 60_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {}
    await sleep(500);
  }
  throw new Error(`smoke: ${url} did not answer within ${ms} ms`);
}

let server = null;
if (!process.env.SMOKE_URL) {
  server = spawn(process.execPath, [path.join(ROOT, "node_modules", "next", "dist", "bin", "next"), "start", "-p", String(PORT)], { cwd: ROOT, stdio: "inherit" });
}

// The installed Google Chrome, never Playwright's bundled Chromium (CVE-2026-118306 et al). A failed
// launch (no Chrome here, or one older than the patched build) stops the server it would otherwise leave holding the port.
const browser = await launchChrome({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] })
  .catch((error) => {
    server?.kill();
    throw error;
  });
try {
  await waitFor(BASE);

  // The longest airport names in that short window's title row, which the counts must not cover (scripts/lib/legacy/title-row.mjs; e2e/chrome/title-row.spec.ts).
  await titleRowChecks({ browser, base: BASE, check });
  await titleRowPointerChecks({ browser, base: BASE, check });

  // Phones: every control on screen at every width and text size, the inputs' size, and the hidden map at rest (scripts/lib/legacy/phone.mjs; e2e/chrome/phone.spec.ts).
  await phoneChecks({ browser, base: BASE, check });

  // A tall flight card in the wide column: the column scrolls as one to each tab's last row (scripts/lib/legacy/wide-column.mjs; e2e/chrome/wide-column.spec.ts).
  await wideColumnChecks({ browser, base: BASE, check });

  // My location and Overhead: geolocation granted and denied at a fixture position near ATL, the list order, the radius change, and the position kept out of the address and a share link (scripts/lib/legacy/my-location.mjs; e2e/chrome/my-location.spec.ts).
  await myLocationChecks({ browser, base: BASE, check });

  // Back, Escape and the address: each open layer an entry, closed by either, with the map, the address and a Journey where they were (scripts/lib/legacy/back.mjs; e2e/chrome/back.spec.ts).
  await backChecks({ browser, base: BASE, check });
  await sheetChecks({ browser, base: BASE, check });
  // Criterion k: no control off the screen or under another, at every size, in each Theme and state (scripts/lib/legacy/fit.mjs; e2e/chrome/fit.spec.ts).
  await tallDockedChecks({ browser, base: BASE, check });
  await fitChecks({ browser, base: BASE, check });
} catch (error) {
  check("smoke run completed", false, String(error));
} finally {
  await browser.close();
  server?.kill();
}

console.log(`\n${results.length - failures}/${results.length} checks passed`);
process.exit(failures ? 1 : 0);
