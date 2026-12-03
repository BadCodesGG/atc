/**
 * End-to-end smoke runner: boots the production build and runs the sub-suites (scripts/smoke-*.mjs) in one
 * browser. The page, theme, layout and graphics checks that used to live here are Playwright specs in e2e/airport.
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
import { journeyLiveChecks } from "./smoke-journey-live.mjs";
import { journeyProcedureChecks } from "./smoke-journey-procedures.mjs";
import { mapSelectChecks } from "./smoke-map-select.mjs";
import { cardPhotoChecks } from "./smoke-card-photo.mjs";
import { myLocationChecks } from "./smoke-my-location.mjs";
import { phoneChecks } from "./smoke-phone.mjs";
import { procedureChecks } from "./smoke-procedures.mjs";
import { remoteFlightChecks } from "./smoke-remote-flight.mjs";
import { titleRowChecks, titleRowPointerChecks } from "./smoke-title-row.mjs";
import { wideColumnChecks } from "./smoke-wide-column.mjs";
import { trackerMotionChecks } from "./smoke-tracker-motion.mjs";
import { sharedTrackerChecks } from "./smoke-shared-tracker.mjs";
import { enRouteChaseChecks } from "./smoke-en-route-chase.mjs";
import { resumeFollowChecks } from "./smoke-resume-follow.mjs";
import { enRouteCameraChecks } from "./smoke-en-route-cameras.mjs";
import { enRouteJourneyChecks } from "./smoke-en-route-journey.mjs";
import { backChecks } from "./smoke-back.mjs";
import { sheetChecks } from "./smoke-sheet.mjs";
import { fitChecks, tallDockedChecks } from "./smoke-fit.mjs";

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

  // The longest airport names in that short window's title row, which the counts must not cover (scripts/smoke-title-row.mjs).
  await titleRowChecks({ browser, base: BASE, check });
  await titleRowPointerChecks({ browser, base: BASE, check });

  // Phones: every control on screen at every width and text size, the inputs' size, and the hidden map at rest (scripts/smoke-phone.mjs).
  await phoneChecks({ browser, base: BASE, check });

  // A tall flight card in the wide column: the column scrolls as one to each tab's last row (scripts/smoke-wide-column.mjs).
  await wideColumnChecks({ browser, base: BASE, check });

  // The published approach and climb-out paths, cited on the card (scripts/smoke-procedures.mjs).
  await procedureChecks({ browser, base: BASE, check });
  await remoteFlightChecks({ browser, base: BASE, check });

  // A flight selected on the world map: its card, Escape, the lost state, a link, and the card clear of the chrome (scripts/smoke-map-select.mjs).
  await mapSelectChecks({ browser, base: BASE, check });
  await cardPhotoChecks({ browser, base: BASE, check });

  // My location and Overhead: geolocation granted and denied at a fixture position near ATL, the list order, the radius change, and the position kept out of the address and a share link (scripts/smoke-my-location.mjs).
  await myLocationChecks({ browser, base: BASE, check });

  // The published procedures in the gate-to-gate journey, and the journey panel's "from" for a flight picked on the map (scripts/smoke-journey-procedures.mjs).
  await journeyProcedureChecks({ browser, base: BASE, check });

  // The journey under what the live feed brings that the recording does not: a hand into the airport already on show, a quiet transponder, a feed that loses the aircraft (scripts/smoke-journey-live.mjs).
  await journeyLiveChecks({ browser, base: BASE, check });

  // The Tracker's motion rules in the page's own frames: no aircraft steps back along its track or jumps as reads arrive (scripts/smoke-tracker-motion.mjs).
  await trackerMotionChecks({ browser, base: BASE, check });

  // The page's one tracker: the Diorama, the World map and the Journey draw a followed flight at the same place in a frame (scripts/smoke-shared-tracker.mjs).
  await sharedTrackerChecks({ browser, base: BASE, check });

  // The En-route view: a followed flight in Chase, with terrain and its model, and back to Map with the terrain gone (scripts/smoke-en-route-chase.mjs).
  await enRouteChaseChecks({ browser, base: BASE, check });
  // The Resume: a flight followed in Chase is followed again after a reload and from a share link; one gone from the feed is said so (scripts/smoke-resume-follow.mjs).
  await resumeFollowChecks({ browser, base: BASE, check });

  // The En-route view's cameras: Chase, Cockpit, Side and Top by button and key, held across reads, and a drag that eases back (scripts/smoke-en-route-cameras.mjs).
  await enRouteCameraChecks({ browser, base: BASE, check });

  // The En-route view in the Journey: Chase from Atlanta's Diorama to Charlotte's Approach, the switch on phone and tablet, and the fallback to Map (scripts/smoke-en-route-journey.mjs).
  await enRouteJourneyChecks({ browser, base: BASE, check });

  // Back, Escape and the address: each open layer an entry, closed by either, with the map, the address and a Journey where they were (scripts/smoke-back.mjs).
  await backChecks({ browser, base: BASE, check });
  await sheetChecks({ browser, base: BASE, check });
  // Criterion k: no control off the screen or under another, at every size, in each Theme and state (scripts/smoke-fit.mjs).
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
