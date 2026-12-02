/**
 * End-to-end smoke test: boots the production build and drives the page in a real browser.
 *
 *   npm run build && npm run test:smoke        starts `next start` on SMOKE_PORT (3119) and stops it after
 *   SMOKE_URL=http://localhost:3109 npm run test:smoke    uses a server already running
 *   SMOKE_OWN=1 ...                                         this file's own checks, without the suites of their own
 *
 * The page checks run on the frozen fixture (`?fixture=1`), so they never depend on what is in the
 * sky; only the two API checks touch the live upstreams. Exits 1 on the first failed check.
 */

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchChrome } from "./lib/chrome.mjs";
import { journeyLiveChecks } from "./smoke-journey-live.mjs";
import { graphicsChecks } from "./smoke-graphics.mjs";
import { journeyProcedureChecks } from "./smoke-journey-procedures.mjs";
import { mapLabelChecks } from "./smoke-map-labels.mjs";
import { mapSelectChecks } from "./smoke-map-select.mjs";
import { cardPhotoChecks } from "./smoke-card-photo.mjs";
import { myLocationChecks } from "./smoke-my-location.mjs";
import { phoneChecks } from "./smoke-phone.mjs";
import { procedureChecks } from "./smoke-procedures.mjs";
import { remoteFlightChecks } from "./smoke-remote-flight.mjs";
import { runwayVisibleChecks } from "./smoke-runway-visible.mjs";
import { titleRowChecks, titleRowPointerChecks } from "./smoke-title-row.mjs";
import { wideColumnChecks } from "./smoke-wide-column.mjs";
import { trackerMotionChecks } from "./smoke-tracker-motion.mjs";
import { sharedTrackerChecks } from "./smoke-shared-tracker.mjs";
import { enRouteChaseChecks } from "./smoke-en-route-chase.mjs";
import { resumeFollowChecks } from "./smoke-resume-follow.mjs";
import { enRouteCameraChecks } from "./smoke-en-route-cameras.mjs";
import { enRouteJourneyChecks } from "./smoke-en-route-journey.mjs";
import { airportPickChecks } from "./smoke-airport-pick.mjs";
import { backChecks } from "./smoke-back.mjs";
import { sheetChecks } from "./smoke-sheet.mjs";
import { fitChecks, tallDockedChecks } from "./smoke-fit.mjs";
import { CARD, closeMenu, headText, heightIs, isDocked, openMenu, pressInMenu, searchFor, sheetTo } from "./lib/sheet.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.SMOKE_PORT ?? 3119);
const BASE = process.env.SMOKE_URL ?? `http://localhost:${PORT}`;
const THEMES = ["light", "dark", "satellite"];
/** This file's own checks only, not the suites it runs after them. */
const OWN = process.env.SMOKE_OWN === "1";
/** What a page loaded on an airport waits for: its movements' rows (it opens with nothing picked, so no card). */
const LOADED = "#movements-rows li";
class Done extends Error {}

let failures = 0;
const results = [];
function check(name, ok, detail = "") {
  results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  console.log(results.at(-1));
  if (!ok) failures++;
}

/** An init script that replaces the Notification API with a recorder (window.__notes), with `permission` (null: no API at all) and, if `opted`, the page's own opt-in stored. */
const recorder = (permission, opted) => `
  window.__asked = 0;
  window.__notes = [];
  ${permission === null ? "delete window.Notification;" : `
  class N {
    static permission = "${permission}";
    static async requestPermission() { window.__asked++; N.permission = "granted"; return "granted"; }
    constructor(title, opts) { window.__notes.push({ title, body: opts?.body }); }
  }
  window.Notification = N;`}
  ${opted ? 'localStorage.setItem("atc-alerts", "on");' : ""}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Chrome's own note that the software GPU stalled ("[.WebGL-0x…]GL Driver Message (OpenGL, Performance,
 * …): GPU stall due to ReadPixels"): it comes from the driver on a canvas screenshot, not from the page.
 */
const GL_DRIVER_NOTE = /^\[\.WebGL-0x[0-9a-f]+\]GL Driver Message \(OpenGL, Performance, /;

/**
 * A blit the software GPU (ANGLE on SwiftShader, Chrome 158.0.8127.38, November 2026) rejects now and then:
 * "[.WebGL-0x…] GL_INVALID_OPERATION: glBlitFramebuffer: Blit feedback loop: the read and draw framebuffers
 * are the same.", reported as a warning. It is rare and predates the en-route work: once in a full smoke run
 * on ticket/23, once in 10 loops of the share steps on origin/main (on the DFW Diorama), none in 10 such loops
 * on ticket/23. A probe on the page's own blitFramebuffer (three.js's MSAA resolve, 20 to 25 a page) found
 * the read and draw bindings the same, or a GL error after the blit, in none of 70 loops; the message never
 * came while the probe was in, so the blit is attributed to Chrome, not proven to be Chrome's. Only this
 * exact message is let through; any other GL error still counts.
 */
const GL_BLIT_FEEDBACK = /^\[\.WebGL-0x[0-9a-f]+\] GL_INVALID_OPERATION: glBlitFramebuffer: Blit feedback loop: the read and draw framebuffers are the same\.$/;

/** A console message that counts against a clean console: an error or a warning, but for the driver's performance notes and the blit message above. */
const isConsoleProblem = (m) => (m.type() === "error" || m.type() === "warning") && !GL_DRIVER_NOTE.test(m.text()) && !GL_BLIT_FEEDBACK.test(m.text());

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

/** The upstreams are live and rate limited, so a 502 is retried a few times before it counts. */
async function fetchOk(url, tries = 4) {
  let res;
  for (let i = 0; i < tries; i++) {
    res = await fetch(url);
    if (res.status === 200) return res;
    await sleep(5_000);
  }
  return res;
}

/** True when the canvas shows a picture rather than one flat colour: a flat frame compresses to almost nothing. */
async function canvasDraws(page) {
  // The diorama's canvas; the world map under it has its own.
  const box = await page.locator("[role='application'] canvas").boundingBox();
  // A software GPU draws slowly; give it time rather than failing on a busy machine.
  const shot = await page.screenshot({ clip: box, timeout: 30_000, animations: "allow", caret: "initial" });
  return shot.length > 20_000;
}

async function boxes(page, selectors) {
  const out = {};
  for (const [name, sel] of Object.entries(selectors)) {
    const loc = page.locator(sel).first();
    out[name] = (await loc.count()) && (await loc.isVisible()) ? await loc.boundingBox() : null;
  }
  return out;
}

// The line crediting adsb.lol and adsb.fi, along the foot of every view.
const DATA_CREDIT = "p:has(> a[href='https://adsb.fi'])";
const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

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

  // The routes.
  check("page answers 200", (await fetch(BASE)).status === 200);
  const traffic = await fetchOk(`${BASE}/api/traffic/atl`);
  const trafficBody = traffic.status === 200 ? await traffic.json() : null;
  check("/api/traffic/atl answers 200 with aircraft and a routes map", Array.isArray(trafficBody?.aircraft) && typeof trafficBody?.routes === "object", `status ${traffic.status}`);
  check("/api/traffic for an unlisted airport is a 404", (await fetch(`${BASE}/api/traffic/lhr`)).status === 404);
  check("/api/hex for anything but six hex digits is a 400, before adsb.lol is asked", (await fetch(`${BASE}/api/hex/a1b2c3d4`)).status === 400 && (await fetch(`${BASE}/api/hex/~a1b2c`)).status === 400);
  const status = await fetchOk(`${BASE}/api/status`);
  const statusBody = status.status === 200 ? await status.json() : null;
  check("/api/status answers 200 with an airports map", typeof statusBody?.airports === "object" && statusBody.airports !== null, `status ${status.status}`);

  // Every theme draws, on the fixture, with a clean console.
  for (const theme of THEMES) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const problems = [];
    page.on("console", (m) => {
      if (isConsoleProblem(m)) problems.push(m.text());
    });
    page.on("pageerror", (e) => problems.push(String(e)));
    await page.goto(`${BASE}/?fixture=1${theme === "light" ? "" : `&theme=${theme}`}`);
    // The page opens on the airport with nothing picked: its movements' rows are what a load waits for.
    await page.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
    await sleep(1500);
    check(`${theme}: the WebGL canvas draws`, await canvasDraws(page));
    check(`${theme}: page carries the theme`, (await page.locator("main").getAttribute("data-theme")) === theme);
    check(`${theme}: console stays clean`, problems.length === 0, problems.slice(0, 3).join(" | "));
    await page.close();
  }

  // Interaction, on the light theme at a wide size.
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const problems = [];
    page.on("console", (m) => {
      if (isConsoleProblem(m)) problems.push(m.text());
    });
    page.on("pageerror", (e) => problems.push(String(e)));
    await page.goto(`${BASE}/?fixture=1`);
    const card = page.locator("section[aria-label^='Selected flight']");
    await page.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });

    // A row of the movements list selects its flight in the card.
    const rows = page.locator("#movements-list li button");
    const n = await rows.count();
    check("the movements list has rows", n > 0, `${n} rows`);
    const pick = rows.nth(Math.min(1, n - 1));
    const callsign = ((await pick.locator("span.truncate").first().innerText()).split(" ")[0] ?? "").trim();
    await pick.click();
    await page.waitForFunction((c) => document.querySelector("section[aria-label^='Selected flight'] h2")?.textContent === c, callsign, { timeout: 5_000 }).catch(() => {});
    check("clicking a row selects that flight in the card", (await card.locator("h2").innerText()) === callsign, callsign);

    // A flight with a known route shows it in the card. A picked flight's card stands over the list: Escape
    // closes it, back to the list.
    await page.keyboard.press("Escape");
    await card.waitFor({ state: "detached", timeout: 5_000 }).catch(() => {});
    const routed = page.locator("#movements-list li button", { hasText: / (to|from) [A-Z]{3}/ });
    if (await routed.count()) {
      await routed.first().click();
      await sleep(400);
      const route = await card.locator("[data-route]").innerText().catch(() => "");
      // The arrow is hidden from screen readers, which hear a visually hidden "to" instead.
      check("a routed flight shows its route on the card", /[A-Z]{3}\s*→\s*to\s*[A-Z]{3}/.test(route), route.replace(/\s+/g, " "));
    } else {
      check("a routed flight shows its route on the card", false, "no routed row in the fixture's top rows");
    }
    check("the card says what the FAA reports (the fixture: nothing)", (await card.locator("[data-delays]").innerText()).startsWith("No FAA delay programs at ATL"));

    // Follow engages, at once, and a drag on the map lets go. The toggle's name says what a press does
    // (Follow, then Stop following) and data-follow carries the state.
    const follow = card.locator("[data-follow]").first();
    const pressed = async () => (await follow.getAttribute("data-follow").catch(() => null)) === "on";
    await follow.click();
    check("Follow this flight engages, its name then Stop following", (await pressed()) && (await follow.getAttribute("aria-label")) === "Stop following this flight");
    // The view buttons still work while following: Zoom in moves the camera, and Follow holds.
    const labelAt = () => page.evaluate(() => document.querySelector(".scene-label")?.style.transform ?? "");
    // Wait for Follow's own ease to finish, or the camera moving on its own would pass the check.
    const settle = async () => {
      let last = await labelAt();
      // Readings far enough apart that a frame is drawn between them, even under a software renderer.
      for (let i = 0; i < 16; i++) {
        await sleep(2500);
        const now = await labelAt();
        if (now === last) return now;
        last = now;
      }
      return null;
    };
    const settled = await settle();
    // Docked, zoom is on the map (the Zoom group); a phone's is in the menu.
    await page.getByRole("group", { name: "Zoom" }).getByRole("button", { name: "Zoom in" }).click();
    // Until a frame drawn after the zoom has moved the label: a software renderer can take seconds to draw one.
    await page
      .waitForFunction((before) => (document.querySelector(".scene-label")?.style.transform ?? "") !== before, settled, { timeout: 20_000 })
      .catch(() => {});
    check("Zoom in works while following, and Follow holds", settled !== null && (await labelAt()) !== settled && (await pressed()));
    await page.mouse.move(500, 500);
    await page.mouse.down();
    await page.mouse.move(560, 460, { steps: 6 });
    await page.mouse.up();
    await sleep(400);
    check("dragging the map lets go of the followed flight", !(await pressed()));

    // The wheel zooms, and Reset view goes back to the framed view. Zoomed in close, the airport's
    // labels project far off the screen: the case that once let the page scroll when Reset view, which
    // had focus, went away.
    await page.mouse.move(600, 450);
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, -200);
      await sleep(60);
    }
    await sleep(400);
    // Reset view is in the menu's View group, there while the view has moved.
    const reset = page.locator("section[aria-label='Menu']").getByRole("button", { name: "Reset view" });
    await openMenu(page);
    check("zooming offers Reset view", await reset.isVisible());
    await closeMenu(page);
    const offscreen = await page.evaluate(() =>
      Math.max(
        ...[...document.querySelectorAll(".scene-label")].map((l) => {
          const r = l.getBoundingClientRect();
          return Math.max(-r.top, -r.left, r.bottom - window.innerHeight, r.right - window.innerWidth);
        }),
      ),
    );
    check("zoomed in close, labels lie well off the screen (the scroll case is real)", offscreen > 200, `${Math.round(offscreen)} px out`);
    // Whatever might try (focus moving, a find in the page, a label scrolled into view), the page must not move.
    const shifted = await page.evaluate(() => {
      const main = document.querySelector("main");
      const far = [...document.querySelectorAll(".scene-label")].sort((p, q) => q.getBoundingClientRect().bottom - p.getBoundingClientRect().bottom)[0];
      far?.scrollIntoView();
      main.scrollTop += 300;
      main.scrollLeft += 300;
      const moved = main.scrollTop + main.scrollLeft + window.scrollY + window.scrollX;
      main.scrollTop = main.scrollLeft = 0;
      return moved;
    });
    check("zoomed in close, nothing can scroll the page", shifted === 0, `moved ${shifted} px`);
    await openMenu(page);
    await reset.focus();
    await reset.click();
    await reset.waitFor({ state: "detached", timeout: 5_000 }).catch(() => {});
    check("Reset view returns to the framed view", (await reset.count()) === 0);
    await closeMenu(page);
    check("nothing scrolls the page", (await page.evaluate(() => document.querySelector("main").scrollTop)) === 0);

    // The keyboard moves the view too: the model takes focus, and plus zooms in, as the button does.
    const map = page.getByRole("application");
    await map.focus();
    await page.keyboard.press("+");
    await sleep(600);
    const focused = await map.evaluate((el) => el === document.activeElement);
    await openMenu(page);
    await reset.waitFor({ timeout: 5_000 }).catch(() => {});
    check("the model takes focus and plus zooms in", focused && (await reset.isVisible()));
    await reset.click();
    await reset.waitFor({ state: "detached", timeout: 5_000 }).catch(() => {});
    await closeMenu(page);

    // A camera mode keeps the reader in it while they look around: a drag in Drone stays in Drone and
    // moves the view; Escape goes back to the orbit.
    const cameraOn = (name) => page.getByRole("group", { name: "Camera" }).getByRole("button", { name, exact: true }).getAttribute("aria-pressed");
    await page.getByRole("group", { name: "Camera" }).getByRole("button", { name: "Drone", exact: true }).click();
    await sleep(2500);
    const droneAt = await labelAt();
    await page.mouse.move(600, 450);
    await page.mouse.down();
    await page.mouse.move(420, 500, { steps: 8 });
    await page.mouse.up();
    await sleep(1500);
    check("a drag in Drone keeps Drone and moves the view", (await cameraOn("Drone")) === "true" && (await labelAt()) !== droneAt);
    // Escape closes the picked flight's card first (Back's order: the card is the layer on top), then the camera.
    await page.keyboard.press("Escape");
    await card.waitFor({ state: "detached", timeout: 5_000 }).catch(() => {});
    check("Escape closes the picked flight's card first, Drone kept", (await card.count()) === 0 && (await cameraOn("Drone")) === "true");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.querySelector("[role='group'][aria-label='Camera'] button[aria-pressed='true']")?.textContent?.trim() === "Orbit", null, { timeout: 8_000 }).catch(() => {});
    check("Escape goes back to Orbit", (await cameraOn("Orbit")) === "true");
    await sleep(1600);

    // The theme switch, in the menu.
    await pressInMenu(page, "Map style", "Dark");
    await page.waitForFunction(() => document.querySelector("main")?.dataset.theme === "dark", null, { timeout: 5_000 }).catch(() => {});
    check("the theme switch changes the theme and the address", (await page.locator("main").getAttribute("data-theme")) === "dark" && page.url().includes("theme=dark"));
    await sleep(1200);
    check("the switched theme draws", await canvasDraws(page));
    check("interaction console stays clean", problems.length === 0, problems.slice(0, 3).join(" | "));
    await page.close();
  }

  // The airport picker: choosing PIT loads it, keeps the fixture in the address, and with no recorded
  // traffic there says so in one line instead of empty counts.
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${BASE}/?fixture=1`);
    await page.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
    await page.getByRole("button", { name: /change airport/ }).click();
    const search = page.getByRole("combobox", { name: /Search airports/ });
    await search.fill("pit");
    await search.press("Enter");
    await page.waitForFunction(() => location.search.includes("airport=pit"), null, { timeout: 10_000 }).catch(() => {});
    await page.locator(".atc-title", { hasText: "PIT" }).waitFor({ timeout: 30_000 }).catch(() => {});
    check("the picker switches to PIT, in the header and the address", (await page.locator(".atc-title").innerText()).includes("PIT") && page.url().includes("fixture=1"));
    await page.locator("#movements-list").waitFor({ timeout: 30_000 }).catch(() => {});
    const empty = await page.locator("#movements-list").innerText().catch(() => "");
    check("with no traffic, one plain line and no zero pills", /No aircraft/.test(empty) && !/at gates/.test(empty) && !/\d/.test(await page.locator("#column-tab-movements").innerText()), empty);
    await page.close();
  }

  // Search: a gate eases the camera there and names it, and `?airport=&flight=` opens that airport with the
  // flight selected. (A flight found elsewhere is smoke-remote-flight.mjs's.)
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const card = page.locator("section[aria-label^='Selected flight']");
    await page.goto(`${BASE}/?fixture=1`);
    await page.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
    const box = page.locator("#atc-search");
    await searchFor(page, "B12");
    await page.locator("[role='option']", { hasText: "Gate B12" }).first().waitFor({ timeout: 5_000 }).catch(() => {});
    await box.press("Enter");
    await page.locator("[data-search-place]").waitFor({ timeout: 5_000 }).catch(() => {});
    await sleep(2500);
    const named = await page.locator("[data-search-place]").evaluate((el) => ({ text: el.textContent, visible: el.style.visibility !== "hidden" })).catch(() => null);
    check("a gate from the search is named where the camera stops", named?.text === "Gate B12" && named.visible, JSON.stringify(named));

    await page.goto(`${BASE}/?fixture=1&airport=dfw&flight=AAL972`);
    await page.locator(".atc-title", { hasText: "DFW" }).waitFor({ timeout: 30_000 });
    await card.waitFor({ timeout: 30_000 });
    await page.waitForFunction(() => document.querySelector("section[aria-label^='Selected flight'] h2")?.textContent === "AAL972", null, { timeout: 10_000 }).catch(() => {});
    check("?airport=dfw&flight= opens DFW with that flight selected, and drops the flight from the address", (await card.locator("h2").innerText()) === "AAL972" && !page.url().includes("flight="), page.url());

    // On the map, a gate at the airport already chosen lands on the diorama and goes there.
    await page.goto(`${BASE}/?fixture=1#map=6.5/33.5/-84.4`);
    await page.locator("main[data-on-map]").waitFor({ timeout: 30_000 }).catch(() => {});
    await sleep(3000);
    await searchFor(page, "B12");
    await page.locator("[role='option']", { hasText: "Gate B12" }).first().waitFor({ timeout: 10_000 }).catch(() => {});
    await box.press("Enter");
    await page.waitForFunction(() => !document.querySelector("main")?.dataset.onMap && document.querySelector("[data-search-place]")?.textContent === "Gate B12", null, { timeout: 60_000 }).catch(() => {});
    check("on the map, a gate here lands on the diorama and names the gate", !(await page.locator("main").getAttribute("data-on-map")) && (await page.locator("[data-search-place]").textContent().catch(() => null)) === "Gate B12");

    await page.close();
  }

  // Filters: the airline choice narrows the counts and the movements list, lives in the address, fades the
  // rest in the diorama, and a link carrying it opens the same way. The fixture is Atlanta's frozen moment:
  // 29 aircraft, 17 of them Delta.
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const problems = [];
    page.on("console", (m) => {
      if (isConsoleProblem(m)) problems.push(m.text());
    });
    page.on("pageerror", (e) => problems.push(String(e)));
    await page.goto(`${BASE}/?fixture=1`);
    await page.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
    // The filters are in the menu, and the counts in the airport's title row, which the menu's own stands over.
    const trigger = page.locator("button[aria-label^='Filters']");
    const panel = page.locator("section[aria-label='Filters']");
    const filters = async () => {
      await openMenu(page);
      if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click();
    };
    // The title row's counts are the Diorama's, taken as it draws: a software GPU on a busy machine draws a frame
    // seconds after the filter changed, so the counts are read once they say what is wanted, or after 20 s.
    const tracked = async (want) => {
      await closeMenu(page);
      if (want) await page.waitForFunction((src) => new RegExp(src).test(document.querySelector("[data-sheet-head]")?.innerText.replace(/\s+/g, " ") ?? ""), want.source, { timeout: 20_000 }).catch(() => {});
      return headText(page);
    };
    const unfiltered = await tracked(/Live 29 tracked/);
    await openMenu(page);
    check("filters: nothing is filtered at first", (await trigger.getAttribute("aria-label")) === "Filters" && /\b29 tracked/.test(unfiltered) && !/ of 29/.test(unfiltered), unfiltered);
    await filters();
    check("filters: the button opens a panel that lists the airlines in the traffic with their counts", (await panel.isVisible()) && (await panel.getByRole("button", { name: /^Delta\s*17$/ }).count()) === 1);
    await panel.getByRole("button", { name: /^Delta/ }).click();
    // A software GPU draws a frame slowly, and the chrome catches up on the next one.
    await page.waitForFunction(() => /17 of 29 aircraft shown/.test(document.querySelector("section[aria-label='Filters']")?.innerText ?? ""), null, { timeout: 20_000 }).catch(() => {});
    check("filters: choosing Delta writes it into the address", new URL(page.url()).searchParams.get("airline") === "DAL", page.url());
    check("filters: the panel says how many are shown", /17 of 29 aircraft shown/.test(await panel.innerText()));
    const narrowed = await tracked(/17 of 29 tracked/);
    check("filters: the counts say what is shown of the whole", /17 of 29 tracked/.test(narrowed), narrowed);
    const callsigns = await page.locator("#movements-list li button").evaluateAll((els) => els.map((e) => e.innerText.trim().split(" ")[0].split(String.fromCharCode(10))[0]));
    check("filters: the movements list holds only Delta flights", callsigns.length > 0 && callsigns.every((c) => c.startsWith("DAL")), callsigns.join(" "));
    // Escape closes the menu, the filters with it, and gives the focus back to what had it: the menu's button,
    // opened here by a real press (which focuses it) rather than a scripted click (which leaves the focus where it was).
    await page.locator("[data-open-menu]").click();
    await page.locator("section[aria-label='Menu']").waitFor();
    await filters();
    await page.keyboard.press("Escape");
    await page.locator("section[aria-label='Menu']").waitFor({ state: "detached", timeout: 5_000 }).catch(() => {});
    // The focus goes back in the next frame, which a software GPU on a busy machine can take a while to draw.
    await page.waitForFunction(() => document.activeElement?.matches("[data-open-menu]"), null, { timeout: 5_000 }).catch(() => {});
    check("filters: Escape closes the menu with the panel and gives the menu's button its focus", (await page.locator("section[aria-label='Menu']").count()) === 0 && (await page.locator("[data-open-menu]").evaluate((el) => el === document.activeElement)));
    // The diorama fades what is filtered out rather than dropping it, so its canvas still draws.
    check("filters: the diorama still draws", await canvasDraws(page));
    await filters();
    await panel.getByRole("button", { name: "Clear" }).click();
    await page.waitForFunction(() => !/of 29 aircraft shown/.test(document.querySelector("section[aria-label='Filters']")?.innerText ?? ""), null, { timeout: 20_000 }).catch(() => {});
    const cleared = await tracked(/Live 29 tracked/);
    check("filters: Clear takes the filter out of the address and the counts", !new URL(page.url()).searchParams.has("airline") && /\b29 tracked/.test(cleared) && !/ of 29/.test(cleared), `${page.url()} ${cleared}`);
    check("filters: console stays clean", problems.length === 0, problems.slice(0, 3).join(" | "));
    await page.close();

    // A link that carries the filter opens filtered, with the right button state.
    const shared = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await shared.goto(`${BASE}/?fixture=1&airline=dal,xx,UAL`);
    await shared.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
    await shared.waitForFunction(() => /19\s+of\s+29\s+tracked/.test(document.body.innerText), null, { timeout: 20_000 }).catch(() => {});
    const text = await headText(shared);
    await openMenu(shared);
    const label = await shared.locator("button[aria-label^='Filters']").getAttribute("aria-label");
    check("filters: a link carrying an airline opens filtered, a bad code dropped", label === "Filters, 2 chosen" && /19\s+of\s+29\s+tracked/.test(text), `${label}; ${text}`);
    await shared.close();

    // On the world map the filter narrows the aircraft in view, and the Sheet's title row says so.
    const map = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await map.goto(`${BASE}/?fixture=1&airline=DAL#map=8/33.64/-84.43`);
    await map.locator("main[data-on-map]").waitFor({ timeout: 30_000 }).catch(() => {});
    await map.waitForFunction(() => /\d+ of \d+ aircraft in view/.test(document.querySelector("[data-sheet-head]")?.textContent ?? ""), null, { timeout: 30_000 }).catch(() => {});
    const header = await headText(map);
    check("filters: on the map the Sheet's title row counts the aircraft in view that pass", /\d+ of \d+ aircraft in view/.test(header), header);
    await map.close();
  }

  // The other filters, each through the address (the fixture's 29 aircraft: 12 taxiing, 3 at gates, 3
  // holding, 10 arriving, 1 departing; 18 on the ground, 5 Boeing 737s), then a click in the panel, the
  // board's filtering, and the military flag on the map.
  {
    const open = async (query, wait = /\d+\s+of\s+29\s+tracked/) => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.goto(`${BASE}/?fixture=1&${query}`);
      // The airport's title row carries the counts: "N of 29 tracked".
      await page.locator("[data-sheet-head]").first().waitFor({ state: "attached", timeout: 30_000 });
      await page.waitForFunction((src) => new RegExp(src).test(document.querySelector("[data-sheet-head]")?.innerText ?? ""), wait.source, { timeout: 30_000 }).catch(() => {});
      return page;
    };
    // Read with the menu closed: its own title row stands over the airport's.
    // Waited for as above: the counts come with the Diorama's next frame.
    const tracked = async (page, want) => {
      await closeMenu(page);
      if (want) await page.waitForFunction((src) => new RegExp(src).test((/\d+ of \d+ tracked|\d+ tracked/.exec(document.querySelector("[data-sheet-head]")?.innerText.replace(/\s+/g, " ") ?? "") ?? [""])[0]), want.source, { timeout: 20_000 }).catch(() => {});
      return (/\d+ of \d+ tracked|\d+ tracked/.exec(await headText(page)) ?? [""])[0];
    };
    /** The menu open with its filters panel unfolded. */
    const filtersOf = async (page) => {
      await openMenu(page);
      const trigger = page.locator("button[aria-label^='Filters']");
      if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click();
      return page.locator("section[aria-label='Filters']");
    };
    const cases = [
      ["state=gate", "3 of 29 tracked"],
      ["state=holding", "3 of 29 tracked"],
      ["state=taxiing,departing", "13 of 29 tracked"],
      ["alt=ground", "18 of 29 tracked"],
      ["alt=ground,low", "24 of 29 tracked"],
      ["speed=fast", "6 of 29 tracked"],
      ["type=B737", "5 of 29 tracked"],
      ["from=SRQ", "1 of 29 tracked"],
      ["to=ATL", "5 of 29 tracked"],
      ["mil=1", "0 of 29 tracked"],
      ["airline=DAL&state=taxiing", "7 of 29 tracked"],
    ];
    for (const [query, want] of cases) {
      const page = await open(query, new RegExp(want.replace(/ /g, "\\s+")));
      check(`filters: ?${query} narrows the traffic`, (await tracked(page)).startsWith(want), (await tracked(page)).slice(0, 40));
      await page.close();
    }

    // The panel: a click on a chip in each group, the summary line, and a phone's scrolling panel.
    const page = await open("airline=DAL");
    const panel = await filtersOf(page);
    for (const group of ["Airline", "Aircraft", "Ground state", "Altitude", "Speed", "From", "To", "Military"]) {
      check(`filters: the panel has a ${group} group`, (await panel.getByRole("group", { name: group, exact: true }).count()) === 1);
    }
    await panel.getByRole("button", { name: "Taxiing" }).click();
    await page.waitForFunction(() => /7 of 29 aircraft shown/.test(document.querySelector("section[aria-label='Filters']")?.innerText ?? ""), null, { timeout: 20_000 }).catch(() => {});
    // The summary sits on the button that unfolds the panel, beside it in the menu.
    const summary = await page.locator("[data-filter-summary]").innerText();
    const chosen = await page.locator("button[aria-label^='Filters']").getAttribute("aria-label");
    const both = await tracked(page, /^7 of 29/);
    check("filters: a chip in another group narrows further, and the address holds both", both.startsWith("7 of 29") && new URL(page.url()).searchParams.get("state") === "taxiing" && new URL(page.url()).searchParams.get("airline") === "DAL", `${both}; ${page.url()}`);
    check("filters: the panel header sums the filters up in one line", summary === "Delta · Taxiing", summary);
    check("filters: the button carries the number of choices", chosen === "Filters, 2 chosen", chosen);
    check("filters: the menu's button carries a dot while filters are on", (await page.locator("[data-open-menu] [data-menu-dot]").count()) === 1);
    await (await filtersOf(page)).getByRole("button", { name: "Military only" }).click();
    await page.waitForFunction(() => /0 of 29 aircraft shown/.test(document.querySelector("section[aria-label='Filters']")?.innerText ?? ""), null, { timeout: 20_000 }).catch(() => {});
    const none = await tracked(page, /^0 of 29/);
    check("filters: Military only leaves nothing in the diorama's fixture, and says so in the list", none.startsWith("0 of 29") && (await page.locator("#movements-list").innerText()).includes("No aircraft match the filters"), none);
    await (await filtersOf(page)).getByRole("button", { name: "Clear" }).click();
    await page.close();

    const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await phone.goto(`${BASE}/?fixture=1`);
    await phone.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
    await filtersOf(phone);
    // The menu's panel is the Sheet: its body scrolls, and the Sheet stays inside the screen.
    const small = await phone.evaluate(() => {
      const r = document.querySelector("[data-sheet]").getBoundingClientRect();
      const body = document.querySelector("[data-sheet-body]");
      return { bottom: Math.round(r.bottom), top: Math.round(r.top), scrolls: body.scrollHeight > body.clientHeight, height: window.innerHeight };
    });
    check("filters: on a phone the full panel scrolls inside the screen rather than running off it", small.scrolls && small.bottom <= small.height && small.top >= 0, JSON.stringify(small));
    await phone.close();

    // The board keeps a record of each aircraft, so it filters on what the entry no longer shows too.
    const board = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await board.goto(`${BASE}/?fixture=sequence&airline=DAL`);
    await board.locator("#column-tab-board").waitFor({ timeout: 30_000 });
    await board.locator("#column-tab-board").click();
    await board.locator("[data-board] li").first().waitFor({ timeout: 30_000 }).catch(() => {});
    const rows = (page) => page.locator("[data-board] li > span:first-child").allInnerTexts();
    const dal = await rows(board);
    check("filters: the board lists only the airline's flights", dal.length > 0 && dal.every((c) => c.startsWith("DAL")), dal.slice(0, 4).join(" "));
    await board.close();
    const byType = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await byType.goto(`${BASE}/?fixture=sequence`);
    await byType.locator("#column-tab-board").click();
    await byType.locator("[data-board] li").first().waitFor({ timeout: 30_000 }).catch(() => {});
    const all = (await rows(byType)).length;
    await byType.goto(`${BASE}/?fixture=sequence&type=B717`);
    await byType.locator("#column-tab-board").click();
    await byType.locator("[data-board] li, [data-board]").first().waitFor({ timeout: 30_000 }).catch(() => {});
    await sleep(1500);
    const mds = (await rows(byType)).length;
    check("filters: the board filters on the aircraft's type, which its rows do not carry", mds > 0 && mds < all, `${mds} of ${all}`);
    await byType.close();

    // Military, on the map: the region reads carry the aircraft database's flag, so the Chinooks the
    // recording holds south of Atlanta are the only aircraft left.
    const map = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await map.goto(`${BASE}/?fixture=1&mil=1#map=6.5/32.5/-84.9`);
    await map.waitForFunction(() => /\d+ of \d+ aircraft in view/.test(document.querySelector("[data-sheet-head]")?.textContent ?? ""), null, { timeout: 40_000 }).catch(() => {});
    const header = await headText(map);
    const [shown, total] = (/(\d+) of (\d+) aircraft in view/.exec(header) ?? []).slice(1).map(Number);
    check("filters: on the map military leaves a few of the aircraft in view", shown > 0 && shown < total / 2, header);
    await map.close();
  }

  // Share links: the button copies a link, shows it, and the link opens the same view; a camera, a selected
  // flight, a theme and filters survive the trip, as does a map view; replay time does not, and says so.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
    const page = await context.newPage();
    const problems = [];
    page.on("console", (m) => {
      if (isConsoleProblem(m)) problems.push(m.text());
    });
    await page.goto(`${BASE}/?fixture=1&airline=DAL&state=taxiing&theme=dark`);
    await page.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
    const row = page.locator("#movements-list li button").nth(1);
    const callsign = (await row.innerText()).trim().split(" ")[0].split(String.fromCharCode(10))[0];
    await row.click();
    await page.waitForFunction((c) => document.querySelector("section[aria-label^='Selected flight'] h2")?.textContent === c, callsign, { timeout: 20_000 }).catch(() => {});
    await page.getByRole("group", { name: "Camera" }).getByRole("button", { name: "Tower" }).click();
    await sleep(800);
    await page.getByRole("button", { name: "Share this view" }).click();
    const share = page.locator("section[aria-label='Share this view']");
    await share.locator("[data-share-state='copied']").waitFor({ timeout: 10_000 }).catch(() => {});
    const link = await share.getByLabel("Link to this view").inputValue();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    check("share: the button copies the link and shows it, selected", copied === link && (await share.locator("[data-share-state]").getAttribute("data-share-state")) === "copied", link);
    const parsed = new URL(link);
    check(
      "share: the link carries the theme, the filters, the selected flight and the camera",
      parsed.searchParams.get("theme") === "dark" && parsed.searchParams.get("airline") === "DAL" && parsed.searchParams.get("state") === "taxiing" && parsed.searchParams.get("flight") === callsign && parsed.searchParams.get("camera") === "tower" && parsed.searchParams.get("fixture") === "1" && parsed.hash === "",
      link,
    );
    check("share: nothing says replay time is lost while the picture is live", (await share.locator("[data-share-replay]").count()) === 0);

    // The first page rests while the link is opened: two WebGL pages on a software GPU starve each other.
    await page.goto("about:blank");
    const opened = await context.newPage();
    await opened.goto(link);
    await opened.locator("section[aria-label^='Selected flight']").waitFor({ timeout: 30_000 });
    await opened.waitForFunction((c) => document.querySelector("section[aria-label^='Selected flight'] h2")?.textContent === c, callsign, { timeout: 30_000 }).catch(() => {});
    await opened.getByRole("group", { name: "Camera" }).getByRole("button", { name: "Tower", pressed: true }).waitFor({ timeout: 20_000 }).catch(() => {});
    const sameView =
      (await opened.locator("main").getAttribute("data-theme")) === "dark" &&
      (await opened.locator("section[aria-label^='Selected flight'] h2").innerText()) === callsign &&
      (await opened.getByRole("group", { name: "Camera" }).getByRole("button", { name: "Tower" }).getAttribute("aria-pressed")) === "true";
    // The filtered traffic, as the menu's filters count it (the card stands over the airport's counts).
    await openMenu(opened);
    await opened.locator("button[aria-label^='Filters']").click();
    const shownOf = (await opened.locator("section[aria-label='Filters']").innerText()).replace(/\s+/g, " ");
    await closeMenu(opened);
    check("share: opening the link lands on the same view: theme, filtered traffic, flight and camera", sameView && /\b7 of 29 aircraft shown/.test(shownOf), shownOf.slice(0, 60));
    check("share: the link's flight and camera are taken up and dropped from the address", !opened.url().includes("flight=") && !opened.url().includes("camera="), opened.url());
    await opened.close();

    // Another airport: the link names it, and the flight is looked for there.
    await page.goto(`${BASE}/?fixture=1&airport=dfw`);
    await page.locator(".atc-title", { hasText: "DFW" }).waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: "Share this view" }).click();
    const dfw = new URL(await page.locator("section[aria-label='Share this view']").getByLabel("Link to this view").inputValue());
    check("share: the link names an airport that is not the default", dfw.searchParams.get("airport") === "dfw" && !dfw.searchParams.has("theme"), dfw.search);

    // On the map: the position, in the hash, and nothing of the diorama.
    await page.goto(`${BASE}/?fixture=1&airline=DAL#map=6.5/33.5/-84.4`);
    await page.locator("main[data-on-map]").waitFor({ timeout: 30_000 }).catch(() => {});
    await sleep(1500);
    await page.getByRole("button", { name: "Share this view" }).click();
    const mapLink = new URL(await page.locator("section[aria-label='Share this view']").getByLabel("Link to this view").inputValue());
    const hash = /^#map=(\d+(\.\d+)?)\/(-?\d+(\.\d+)?)\/(-?\d+(\.\d+)?)/.exec(mapLink.hash);
    check("share: on the map the link holds the map's position, the filters, and no flight or camera", !!hash && Math.abs(Number(hash[3]) - 33.5) < 0.5 && mapLink.searchParams.get("airline") === "DAL" && !mapLink.searchParams.has("flight") && !mapLink.searchParams.has("camera"), mapLink.href);
    const reopened = await context.newPage();
    await reopened.goto(mapLink.href);
    await reopened.locator("main[data-on-map]").waitFor({ timeout: 30_000 }).catch(() => {});
    check("share: that link opens on the map", (await reopened.locator("main").getAttribute("data-on-map")) !== null);
    await reopened.close();

    // A hash with a NaN in it (which the map has been known to write) is dropped, and the page opens on the diorama.
    const bad = await context.newPage();
    const badProblems = [];
    bad.on("pageerror", (e) => badProblems.push(String(e)));
    await bad.goto(`${BASE}/?fixture=1#map=NaN/NaN/NaN`);
    await bad.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
    check("share: a hash with no usable view is dropped and the page opens on the diorama", (await bad.locator("main").getAttribute("data-on-map")) === null && !bad.url().includes("NaN") && badProblems.length === 0, `${bad.url()} ${badProblems.join(" | ")}`);
    await bad.close();
    check("share: console stays clean", problems.length === 0, problems.slice(0, 3).join(" | "));
    await page.close();
    await context.close();

    // Where the Clipboard API is missing the field is the way: the panel says to copy by hand.
    const noClip = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await noClip.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true }));
    await noClip.goto(`${BASE}/?fixture=1`);
    await noClip.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
    await noClip.getByRole("button", { name: "Share this view" }).click();
    const manual = noClip.locator("section[aria-label='Share this view']");
    await manual.locator("[data-share-state='manual']").waitFor({ timeout: 10_000 }).catch(() => {});
    const selected = await manual.getByLabel("Link to this view").evaluate((el) => el.value.length > 0 && el.selectionStart === 0 && el.selectionEnd === el.value.length);
    check("share: with no Clipboard API the link is shown selected and the panel says to copy it", (await manual.innerText()).includes("Copy the link below") && selected);
    await noClip.close();

    // Replaying: the panel says replay time cannot be shared.
    const replay = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await replay.goto(`${BASE}/?fixture=sequence`);
    await replay.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
    await replay.getByRole("button", { name: "10x" }).click();
    await sleep(800);
    await replay.getByRole("button", { name: "Share this view" }).click();
    check("share: while replaying, the panel says replay time can't be shared", (await replay.locator("[data-share-replay]").innerText()).includes("Replay time can't be shared"));
    await replay.close();
  }

  // The LIVE dot carries the feed's state. `&feed=` starts the fixture's feed late or offline, as a
  // rate-limited upstream would leave it; the label is what a reader sees.
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const dot = page.locator("[data-time-bar] [data-live]");
    const label = dot.locator("> span").nth(1);
    for (const [flag, state, pattern] of [
      ["", "fresh", /^LIVE$/],
      ["&feed=stale", "stale", /^LIVE · \d+ s$/],
      ["&feed=offline", "offline", /^Offline$/],
    ]) {
      await page.goto(`${BASE}/?fixture=1${flag}`);
      await page.waitForFunction((s) => document.querySelector("[data-time-bar] [data-live]")?.getAttribute("data-live") === s, state, { timeout: 30_000 }).catch(() => {});
      const text = (await label.innerText().catch(() => "")).trim();
      check(`the LIVE dot reads ${state}`, (await dot.getAttribute("data-live")) === state && pattern.test(text), text);
      if (state === "fresh") check("the fresh dot pulses", (await dot.locator(".live-dot").evaluate((el) => getComputedStyle(el).animationName)) === "live-pulse");
      // A frozen fixture has nothing to replay: the speeds are off, as the slider is, and say why.
      if (state === "fresh") {
        const rates = await Promise.all(["10x", "30x"].map(async (name) => { const rate = page.getByRole("button", { name, exact: true }); return (await rate.isDisabled()) && (await rate.getAttribute("title")) === "Replay builds up while the page is open"; }));
        check("with nothing to replay yet, 10x and 30x are off and say why", rates.every(Boolean), String(rates));
      }
      if (state === "stale") {
        // A software GPU can hold the main thread for a while; the age only has to move on.
        await page.waitForFunction((t) => document.querySelector("[data-time-bar] [data-live] > span:nth-child(2)")?.textContent?.trim() !== t, text, { timeout: 10_000 }).catch(() => {});
        const later = (await label.innerText()).trim();
        check("the late feed's age keeps counting", later !== text && pattern.test(later), `${text} then ${later}`);
      }
      if (state === "offline") {
        const spoken = await dot.locator("[aria-live='polite']").innerText();
        const anim = await dot.locator(".live-dot").evaluate((el) => getComputedStyle(el).animationName);
        check("offline is said politely and does not pulse", spoken === "Offline" && anim === "none", `${spoken}, ${anim}`);
      }
    }
    // On the world map the dot carries the map's own feed, in the same four states (replay is the diorama's).
    for (const [flag, state, pattern] of [
      ["", "fresh", /^LIVE$/],
      ["&feed=stale", "stale", /^LIVE · \d+ s$/],
      ["&feed=offline", "offline", /^Offline$/],
    ]) {
      await page.goto(`${BASE}/?fixture=1${flag}#map=6.5/33.5/-84.4`);
      await page.locator("main[data-on-map]").waitFor({ timeout: 30_000 }).catch(() => {});
      await page.waitForFunction((s) => document.querySelector("[data-time-bar] [data-live]")?.getAttribute("data-live") === s, state, { timeout: 15_000 }).catch(() => {});
      const text = (await label.innerText().catch(() => "")).trim();
      check(`on the map, the LIVE dot reads ${state}`, (await page.locator("main").getAttribute("data-on-map")) === "true" && (await dot.getAttribute("data-live")) === state && pattern.test(text), text);
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`${BASE}/?fixture=1`);
    await dot.waitFor({ timeout: 30_000 });
    check("reduced motion stops the pulse", (await dot.locator(".live-dot").evaluate((el) => getComputedStyle(el).animationName)) === "none");
    await page.close();
  }

  // The recorded sequence: the replay plays and seeks through it, and the board shows what happened in it.
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${BASE}/?fixture=sequence`);
    await page.locator(LOADED).first().waitFor({ state: "attached", timeout: 60_000 });
    await page.locator("#column-tab-board").click();
    await page.locator("[data-board] li").first().waitFor({ timeout: 20_000 }).catch(() => {});
    check("?fixture=sequence fills the board", (await page.locator("[data-board] li").count()) > 5);
    const clock = page.locator("[data-time-bar] > time");
    const live = await clock.innerText();
    await page.getByRole("button", { name: "30x", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("[data-time-bar] button[aria-pressed='true']")?.textContent?.trim() === "30x", null, { timeout: 8_000 }).catch(() => {});
    check("30x replays from the start of the sequence", (await clock.innerText()) !== live);
    check("replaying, the LIVE dot is grey", (await page.locator("[data-time-bar] [data-live]").getAttribute("data-live")) === "replay");
    const scrubber = page.locator("main input[type='range']");
    // The docked Sheet's foot is 400 px wide, on two rows (owner, 2026-12-02): LIVE, the speeds, the clock and Share
    // on one, the scrubber alone on the other, so it has the full 200 px at least. A phone's foot keeps one row
    // (smoke-phone and the phone section below hold it to 60).
    const foot = await page.evaluate(() => {
      const box = (el) => el?.getBoundingClientRect();
      const range = box(document.querySelector("[data-sheet-foot] input[type='range']"));
      const live = box(document.querySelector("[data-sheet-foot] [data-live]")?.closest("button"));
      return { width: range?.width ?? 0, ownRow: !!range && !!live && range.top >= live.bottom - 1 };
    });
    check("1440x900: the docked foot's scrubber has a row of its own under LIVE and at least 200 px", foot.ownRow && foot.width >= 200, JSON.stringify(foot));
    const toLive = async () => {
      await page.getByRole("button", { name: "LIVE", exact: true }).click();
      await page.waitForFunction((t) => document.querySelector("[data-time-bar] > time")?.innerText === t, live, { timeout: 8_000 }).catch(() => {});
    };
    await toLive();
    check("LIVE goes back to the end", (await clock.innerText()) === live, `${live} / ${await clock.innerText()}`);
    // From LIVE a seek plays on at 1x, so however slow a frame is the thumb moves a second a second: a seek
    // that took lands at 120 and creeps on from there, one that was ignored leaves the thumb at the live end.
    // (At 30x a frozen frame let the thumb run 90 s between two reads, and a restart could overwrite the seek.)
    const end = Number(await scrubber.getAttribute("max"));
    const seekedAt = Date.now();
    await scrubber.fill("120");
    await page.waitForFunction(() => Number(document.querySelector("main input[type='range']")?.value) < 200, null, { timeout: 10_000 }).catch(() => {});
    const seeked = Number(await scrubber.inputValue());
    const waited = (Date.now() - seekedAt) / 1000;
    check("the scrubber seeks", end > 200 && seeked >= 120 && seeked <= 120 + waited + 2, `${end} -> ${seeked} after ${waited.toFixed(1)} s`);
    check("a seek leaves LIVE for the replay", (await page.locator("[data-time-bar] [data-live]").getAttribute("data-live")) === "replay");
    await toLive();
    check("LIVE comes back from a seek", (await clock.innerText()) === live, `${live} / ${await clock.innerText()}`);
    await page.close();
  }

  // The world map (`#map=` opens on it): the diorama's chrome (the flight card, the counts, the camera
  // modes, the replay) goes, and what stays covers neither the map's middle nor its credit line.
  // Light and night: the night theme's wider type is what once pushed the map style onto the view buttons.
  for (const [width, height, theme] of [
    [1440, 900, "light"],
    [390, 844, "light"],
    [390, 844, "dark"],
    [800, 494, "light"],
    [800, 494, "dark"],
  ]) {
    const page = await browser.newPage({ viewport: { width, height }, isMobile: width < 500, hasTouch: width < 500 });
    const problems = [];
    page.on("console", (m) => {
      if (isConsoleProblem(m)) problems.push(m.text());
    });
    await page.goto(`${BASE}/?fixture=1${theme === "dark" ? "&theme=dark" : ""}#map=6.5/33.5/-84.4`);
    await page.locator("main[data-on-map]").waitFor({ timeout: 30_000 }).catch(() => {});
    await page.locator(".maplibregl-ctrl-attrib").waitFor({ timeout: 30_000 }).catch(() => {});
    await sleep(1500);
    const size = `${width}x${height}${theme === "dark" ? " dark" : ""}`;
    const gone = await Promise.all(["section[aria-label^='Selected flight']", "#column-tab-movements", "[role='group'][aria-label='Camera']", "#atc-camera", "main > ul", "main input[type='range']"].map((sel) => page.locator(sel).first().isVisible().catch(() => false)));
    check(`${size} on the map: no flight card, counts list, camera modes, legend or replay`, gone.every((v) => !v), String(gone));
    // The map's chrome is the top bar (the picker, search and the menu, which holds the radar, filters, view and map
    // style), the Sheet with the time bar at its foot, the zoom buttons where the Sheet is docked, and the credits.
    const docked = await isDocked(page);
    // A phone's Sheet rests Tucked, its foot (the time bar) shown from Half: the time bar is checked there.
    if (!docked) {
      await sheetTo(page, "half");
      const raised = await boxes(page, { bar: "[data-top-bar]", time: "[data-time-bar]" });
      check(`${size} on the map: at Half the time bar is on screen, clear of the top bar`, !!raised.time && !!raised.bar && !overlaps(raised.time, raised.bar) && raised.time.y + raised.time.height <= height + 0.5, JSON.stringify(raised.time));
      await sheetTo(page, "tucked");
    }
    const b = await boxes(page, {
      bar: "[data-top-bar]",
      search: "[data-open-search]",
      menu: "[data-open-menu]",
      ...(docked ? { zoom: "[role='group'][aria-label='Zoom']", time: "[data-time-bar]" } : {}),
      credit: ".maplibregl-ctrl-attrib",
      data: DATA_CREDIT,
    });
    const sheet = await page.locator("[data-sheet]").boundingBox();
    const names = Object.keys(b).filter((k) => b[k]);
    // The search and menu buttons are in the bar, and the time bar in the Sheet: those pairs are meant to overlap.
    const within = new Set(["bar/search", "bar/menu"]);
    const clashes = [];
    for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) if (!within.has(`${names[i]}/${names[j]}`) && overlaps(b[names[i]], b[names[j]])) clashes.push(`${names[i]}/${names[j]}`);
    for (const name of names.filter((n) => n !== "time")) if (sheet && overlaps(b[name], sheet)) clashes.push(`${name}/sheet`);
    const inside = names.every((n) => b[n].x >= 0 && b[n].y >= 0 && b[n].x + b[n].width <= width + 0.5 && b[n].y + b[n].height <= height + 0.5);
    check(`${size} on the map: the controls and the credit are all on screen and nothing overlaps`, names.length === Object.keys(b).length && inside && clashes.length === 0, `missing: ${Object.keys(b).filter((k) => !b[k]).join(", ") || "none"}; ${clashes.join(", ")}`);
    // The map's middle is clear: nothing but the top bar above it, nothing but the Sheet (Tucked) or, beside the
    // docked panel, the zoom buttons below it.
    const top = b.bar.y + b.bar.height;
    const clear = (docked ? b.zoom.y : sheet.y) - top;
    check(`${size} on the map: the chrome leaves most of the height clear`, width >= 1280 || clear >= height * 0.45, `${Math.round(clear)} px of ${height}`);
    check(`${size} on the map: console stays clean`, problems.length === 0, problems.slice(0, 3).join(" | "));
    await page.close();
  }

  // Aircraft photos (Planespotters) on the flight card. The page asks our own route (/api/photo/<hex>, which reads
  // the API on the server); it is answered here by a stub, so the checks do not depend on a third party; what they
  // check is how the page uses what it is given.
  {
    const API = "/api/photo/";
    const PIC = "https://t.plnspttrs.net/00000/stub_280.svg";
    const LINK = "https://www.planespotters.net/photo/1/stub-aircraft?utm_source=api";
    // The route's answer: the first photo's five fields, or none.
    const stub = (page, photos) =>
      page.route(`**${API}*`, (route) => {
        const p = photos[0];
        return route.fulfill({ json: { photo: p ? { src: p.thumbnail_large.src, width: p.thumbnail_large.size.width, height: p.thumbnail_large.size.height, link: p.link, photographer: p.photographer } : null } });
      });
    const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="280"><rect width="420" height="280" fill="#789"/></svg>';
    const asked = [];
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on("request", (r) => {
      if (new URL(r.url()).pathname.startsWith(API) || r.url().includes("api.planespotters.net")) asked.push(r.url());
    });
    await page.route(PIC, (route) => route.fulfill({ body: SVG, contentType: "image/svg+xml", headers: { "access-control-allow-origin": "*" } }));
    await stub(page, [{ id: "1", thumbnail: { src: PIC, size: { width: 200, height: 133 } }, thumbnail_large: { src: PIC, size: { width: 420, height: 280 } }, link: LINK, photographer: "Test Photographer" }]);

    // A fixture does not ask a third party unless `&photos=1` says so.
    // The page opens with nothing picked: a flight's card is a pick of a movement's row.
    const card = page.locator("section[aria-label^='Selected flight']");
    const pickRow = async () => {
      await page.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
      await page.locator("#movements-rows button").first().click();
      await card.waitFor({ timeout: 30_000 });
    };
    await page.goto(`${BASE}/?fixture=1`);
    await pickRow();
    await sleep(1500);
    check("a fixture page asks Planespotters for nothing and draws no photo", asked.length === 0 && (await page.locator("[data-photo]").count()) === 0);

    await page.goto(`${BASE}/?fixture=1&photos=1`);
    await pickRow();
    const figure = page.locator("[data-photo]");
    await figure.waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});
    check("a flight with a photo shows it on the card", await figure.isVisible());
    const link = figure.locator("a").first();
    check("the picture links to the photo's page as given, without nofollow", (await link.getAttribute("href")) === LINK && !((await link.getAttribute("rel")) ?? "").includes("nofollow"));
    check("the picture is the CDN's URL as given, and the photographer is credited in text beside it", (await figure.locator("img").getAttribute("src")) === PIC && (await figure.locator("figcaption").innerText()).includes("Test Photographer"));
    check("the photo is asked for by hex, once", asked.length === 1 && /\/api\/photo\/[0-9a-f]{6}$/.test(asked[0]), asked.join(" "));

    // No photo: no figure, and no gap where one would go.
    await page.unroute(`**${API}*`);
    await stub(page, []);
    const before = await card.boundingBox();
    await page.goto(`${BASE}/?fixture=1&photos=1`);
    await pickRow();
    await sleep(2000);
    check("a flight without a photo has no photo box", (await page.locator("[data-photo]").count()) === 0 && before !== null);
    await page.close();
  }

  // The weather radar layer (RainViewer): off until asked for, nothing fetched before then, credited while on.
  {
    const INDEX = "https://api.rainviewer.com/public/weather-maps.json";
    const TILE = "https://tilecache.rainviewer.com/";
    const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const requests = { index: 0, tiles: 0 };
    let mode = "ok";
    page.on("request", (r) => {
      if (r.url().startsWith(INDEX)) requests.index++;
      if (r.url().startsWith(TILE)) requests.tiles++;
    });
    await page.route(`${INDEX}*`, (route) => {
      if (mode === "down") return route.fulfill({ status: 503, body: "down", headers: { "access-control-allow-origin": "*" } });
      const now = Math.floor(Date.now() / 1000);
      return route.fulfill({ json: { version: "2.0", generated: now, host: "https://tilecache.rainviewer.com", radar: { past: [{ time: now - 600, path: "/v2/radar/aaaa1111" }, { time: now - 60, path: "/v2/radar/bbbb2222" }], nowcast: [] } }, headers: { "access-control-allow-origin": "*" } });
    });
    await page.route(`${TILE}**`, (route) => route.fulfill({ body: PNG, contentType: "image/png", headers: { "access-control-allow-origin": "*" } }));
    await page.goto(`${BASE}/?fixture=1#map=5.5/38.5/-96`);
    await page.locator("main[data-on-map]").waitFor({ timeout: 30_000 });
    await sleep(2500);
    // The radar's switch is in the menu's Layers group, on the map; its credit on the map above the Sheet.
    const toggle = page.locator("[data-radar] button");
    await openMenu(page);
    check("the radar toggle is on the map, off, and nothing has been fetched for it", (await toggle.getAttribute("aria-pressed")) === "false" && requests.index === 0 && requests.tiles === 0);
    await toggle.click();
    await closeMenu(page);
    await page.waitForFunction(() => document.querySelector("[data-radar-credit] a[href='https://www.rainviewer.com/']"), null, { timeout: 15_000 }).catch(() => {});
    const credit = page.locator("[data-radar-credit] a[href='https://www.rainviewer.com/']");
    await openMenu(page);
    check("on, the radar shows RainViewer's credit with a link", (await toggle.getAttribute("aria-pressed")) === "true" && (await credit.innerText()) === "Weather data by RainViewer");
    await closeMenu(page);
    // The credit shows as the toggle turns on, the frame's age once its index has loaded.
    await page.waitForFunction(() => /^Radar ·/.test(document.querySelector("[data-radar-credit]")?.textContent?.trim() ?? ""), null, { timeout: 15_000 }).catch(() => {});
    const note = (await page.locator("[data-radar-credit]").innerText()).replace(/\s+/g, " ");
    check("on, the radar says how old its frame is, not a clock time", /^Radar · (1 min ago|2 min ago|just now) · Weather data by RainViewer$/.test(note), note);
    await sleep(3000);
    check("on, the newest frame's tiles are drawn from the tile host", requests.index >= 1 && requests.tiles > 0, JSON.stringify(requests));
    const mapCredit = await page.locator(".maplibregl-ctrl-attrib").innerHTML();
    check("the map's own credit line names RainViewer too", mapCredit.includes("rainviewer.com"));
    await openMenu(page);
    await toggle.click();
    check("off again, the credit goes", (await toggle.getAttribute("aria-pressed")) === "false" && (await credit.count()) === 0);

    // An index that is down says so, without an error in the console.
    mode = "down";
    const problems = [];
    page.on("pageerror", (e) => problems.push(String(e)));
    await toggle.click();
    await page.locator("[data-top-chrome] [role='status']").getByText("Radar unavailable right now").waitFor({ timeout: 15_000 }).catch(() => {});
    // Said once, in the notice strip under the top bar; the menu's switch stays the reader's choice, on, and says nothing of it (owner, 2026-12-02).
    const said = async (selector) => page.locator(selector).getByText("Radar unavailable right now").count();
    const shown = await toggle.getAttribute("aria-pressed");
    check("with the radar service down only the notice strip says so, the switch stays on, and the page carries on", (await said("[data-radar]")) === 0 && (await said("[data-top-chrome] [role='status']")) === 1 && shown === "true" && (await credit.count()) === 0 && problems.length === 0, `menu ${await said("[data-radar]")}, strip ${await said("[data-top-chrome] [role='status']")}, pressed ${shown}, ${problems.length} errors`);
    // A press turns the layer off for real: no read of the index from it, the notice gone, and nothing asked after.
    const asked = requests.index;
    await toggle.click();
    await sleep(1500);
    check("pressed while the service is down, the switch turns the layer off and asks nothing of the service", (await toggle.getAttribute("aria-pressed")) === "false" && (await said("[data-top-chrome] [role='status']")) === 0 && requests.index === asked, `pressed ${await toggle.getAttribute("aria-pressed")}, reads ${asked} then ${requests.index}`);
    // On again while it is down, the app retries on its own (from 30 s, backing off): back up, the frame comes with no press.
    await toggle.click();
    await page.locator("[data-top-chrome] [role='status']").getByText("Radar unavailable right now").waitFor({ timeout: 15_000 }).catch(() => {});
    const downReads = requests.index;
    await sleep(3000);
    check("down, the app does not hammer the service between retries", requests.index === downReads, `reads ${downReads} then ${requests.index}`);
    mode = "ok";
    await closeMenu(page);
    await page.waitForFunction(() => /^Radar ·/.test(document.querySelector("[data-radar-credit]")?.textContent?.trim() ?? ""), null, { timeout: 45_000 }).catch(() => {});
    check("with the service back, the app's own retry draws the radar, no press needed", (await credit.count()) === 1 && (await said("[data-top-chrome] [role='status']")) === 0, `reads ${requests.index}`);
    await page.close();
  }

  // Browser alerts: opt-in from the bell, never asked on load, each event notified once. The Notification
  // API is replaced by a recorder, and "?alerts=" plays a scripted run of traffic through the detector.
  {
    const open = async (query, permission, opted) => {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await page.addInitScript(recorder(permission, opted));
      await page.goto(`${BASE}/?fixture=1${query}`);
      await page.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
      return page;
    };
    // The bell's home is the menu: its Alerts group says whether they are on, and the menu's button carries a dot while they are.
    const bell = (page) => page.locator("[data-alerts]");
    const dot = (page) => page.locator("[data-open-menu] [data-menu-dot]").count();
    const notes = (page) => page.evaluate(() => window.__notes.map((n) => n.title));

    // Opt-in: nothing is asked or said on load; the one button asks, and then it is on.
    {
      const page = await open("&alerts=takeoff", "default", false);
      await sleep(3000);
      check("alerts: nothing is asked of the browser or notified on load", (await page.evaluate(() => window.__asked)) === 0 && (await notes(page)).length === 0);
      check("alerts: the menu's button has no dot while they are off", (await dot(page)) === 0);
      await openMenu(page);
      check("alerts: the bell is off and says so", (await page.locator("[data-alerts]").getAttribute("data-alerts")) === "off" && (await bell(page).getAttribute("aria-label")) === "Alerts, off");
      check("alerts: the panel says what they are and offers to turn them on", (await page.locator("[data-alerts-message]").innerText()).includes("pushes back, takes off or lands") && (await page.getByRole("button", { name: "Turn on alerts" }).count()) === 1);
      await page.getByRole("button", { name: "Turn on alerts" }).click();
      await page.waitForFunction(() => document.querySelector("[data-alerts]")?.getAttribute("data-alerts") === "on", null, { timeout: 5_000 }).catch(() => {});
      check("alerts: the click asks the browser once and turns them on", (await page.evaluate(() => window.__asked)) === 1 && (await page.locator("[data-alerts]").getAttribute("data-alerts")) === "on");
      check("alerts: the menu's button carries a dot while they are on", (await dot(page)) === 1);
      await page.waitForFunction(() => window.__notes.length > 0, null, { timeout: 8_000 }).catch(() => {});
      await sleep(2500);
      check("alerts: the scripted takeoff is notified once, however many polls follow it", JSON.stringify(await notes(page)) === JSON.stringify(["AAL200 has taken off"]), JSON.stringify(await notes(page)));
      await page.getByRole("button", { name: "Turn off alerts" }).click();
      await page.waitForFunction(() => document.querySelector("[data-alerts]")?.getAttribute("data-alerts") === "off", null, { timeout: 5_000 }).catch(() => {});
      check("alerts: Turn off alerts turns them off", (await page.locator("[data-alerts]").getAttribute("data-alerts")) === "off");
      await page.close();
    }

    // Each kind, from a page that has opted in: exactly one notification, with the words for it.
    for (const [kind, title] of [
      ["pushback", "DAL100 is pushing back"],
      ["takeoff", "AAL200 has taken off"],
      ["landing", "UAL300 has landed"],
      ["emergency", "SWA400 is squawking 7700"],
      ["military", "Military aircraft in the area"],
    ]) {
      const page = await open(`&alerts=${kind}`, "granted", true);
      // Pushback's script waits out thirty-odd steps before the aircraft moves, which a software GPU can stretch past ten seconds.
      await page.waitForFunction(() => window.__notes.length > 0, null, { timeout: 30_000 }).catch(() => {});
      await sleep(3000);
      check(`alerts: ${kind} is notified exactly once`, JSON.stringify(await notes(page)) === JSON.stringify([title]), JSON.stringify(await notes(page)));
      await page.close();
    }
    {
      const page = await open("&alerts=all", "granted", true);
      // Sixty-odd steps a quarter second apart, which a software GPU can stretch past twenty seconds.
      await page.waitForFunction(() => window.__notes.length >= 5, null, { timeout: 40_000 }).catch(() => {});
      await sleep(2000);
      check("alerts: all five kinds, in turn, once each", (await notes(page)).length === 5, JSON.stringify(await notes(page)));
      await page.close();
    }

    // Where the browser will not do it, the control says so plainly and offers nothing to press.
    for (const [permission, state, words] of [
      ["denied", "blocked", "Notifications are blocked for this site."],
      [null, "unsupported", "This browser does not support notifications"],
    ]) {
      const page = await open("", permission, true);
      await openMenu(page);
      check(`alerts: ${state} says so plainly, with no button to turn them on`, (await page.locator("[data-alerts]").getAttribute("data-alerts")) === state && (await page.locator("[data-alerts-message]").innerText()).startsWith(words) && (await page.locator("[data-alerts] [role='group'] button").count()) === 0);
      await page.close();
    }

    // The bell sits in the menu, behind the top bar's menu button: at the narrowest wide layout, in the theme with
    // the widest type, the bar's picker, search and menu buttons clear each other, and the open menu shows the bell.
    {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      await page.goto(`${BASE}/?fixture=1&theme=satellite`);
      await page.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
      await sleep(800);
      const b = await boxes(page, { picker: "[data-top-bar] > :first-child", search: "[data-open-search]", menu: "[data-open-menu]" });
      const clear = !!b.picker && !!b.search && !!b.menu && !overlaps(b.picker, b.search) && !overlaps(b.picker, b.menu) && !overlaps(b.search, b.menu);
      await openMenu(page);
      check("alerts: at 1280 the top bar's picker, search and menu clear each other, and the menu holds the bell", clear && (await bell(page).isVisible()), JSON.stringify(b));
      await page.close();
    }
  }

  // Gate to gate, on `?fixture=journey` (a recorded Atlanta to Charlotte flight, played compressed, through
  // the live code): Follow on the flight turns its route line into the journey's progress, and once it has
  // climbed out of the diorama the map takes the camera and the journey's own card goes with it.
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const problems = [];
    page.on("console", (m) => {
      if (isConsoleProblem(m)) problems.push(m.text());
    });
    page.on("pageerror", (e) => problems.push(String(e)));
    // Alerts on, to see the live path (the poll, not a script) tell of the followed flight.
    await page.addInitScript(recorder("granted", true));
    // From 90 s in the flight is still taxiing: at 150 s it is already on its takeoff roll, and on a
    // busy machine Follow could land after the takeoff was confirmed, when there is nothing left to tell.
    await page.goto(`${BASE}/?fixture=journey&flight=DAL1947&fixtureFrom=90`);
    const card = page.locator("section[aria-label^='Selected flight']");
    await page.waitForFunction(() => document.querySelector("section[aria-label^='Selected flight'] h2")?.textContent === "DAL1947", null, { timeout: 60_000 }).catch(() => {});
    await card.getByRole("button", { name: "Follow this flight" }).last().click();
    const journey = card.locator("[data-journey]");
    await journey.waitFor({ timeout: 10_000 }).catch(() => {});
    const text = (await journey.innerText().catch(() => "")).replace(/\s+/g, " ");
    check("following a flight leaving ATL shows its journey: both ends and the distance left", /ATL.*CLT/.test(text) && /NM to go/.test(text), text);
    await page.waitForFunction(() => document.querySelector("main")?.dataset.onMap && document.querySelector("section[aria-label^='Followed flight'] [data-journey]"), null, { timeout: 240_000 }).catch(() => {});
    check(
      "climbing out, the map takes the camera and the journey's card goes with it",
      (await page.locator("main").getAttribute("data-on-map")) !== null && (await page.locator("section[aria-label^='Followed flight']").count()) === 1,
    );
    const told = await page.evaluate(() => window.__notes.map((n) => n.title));
    check("alerts: the followed flight's takeoff is notified once, from the live poll", told.filter((t) => t === "DAL1947 has taken off").length === 1, JSON.stringify(told));
    check("journey: console stays clean", problems.length === 0, problems.slice(0, 3).join(" | "));
    await page.close();
  }

  // A phone, and a short landscape window, which docks the Sheet at the right: the top bar, the Sheet (its title row,
  // tabs, card and time bar) and the menu's controls are all on screen and nothing overlaps, at rest and with the
  // card of a routed flight (the tallest card) open.
  for (const [width, height, theme] of [
    [390, 844, "light"],
    [390, 844, "dark"],
    [800, 494, "light"],
    [800, 494, "dark"],
  ]) {
    const page = await browser.newPage({ viewport: { width, height }, isMobile: width < 500, hasTouch: width < 500 });
    await page.goto(`${BASE}/?fixture=1${theme === "dark" ? "&theme=dark" : ""}`);
    await page.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
    await sleep(800);
    const short = height < 640;
    const size = `${width}x${height}${theme === "dark" ? " dark" : ""}`;
    const docked = await isDocked(page);
    check(`${size}: ${short ? "a short landscape window docks the Sheet at the right" : "a phone holds the Sheet at its foot"}`, docked === short);
    // The traffic starts folded: a phone's Sheet Tucked to its title row; docked, the tabs show under it.
    check(`${size}: the traffic panel starts folded to its tabs`, short ? await page.locator("[role='tablist'][aria-label='Traffic']").isVisible() : (await page.locator("[data-sheet]").getAttribute("data-height")) === "tucked");
    /** Boxes of what is on screen, and which of them overlap; the Sheet's own parts lie inside it and are checked against the rest. */
    const layout = async (inSheet) => {
      const b = await boxes(page, { bar: "[data-top-bar]", sheet: "[data-sheet]", ...(docked ? { zoom: "[role='group'][aria-label='Zoom']" } : {}), ...inSheet });
      const names = Object.keys(b).filter((k) => b[k]);
      const own = new Set(Object.keys(inSheet));
      const clashes = [];
      for (let i = 0; i < names.length; i++)
        for (let j = i + 1; j < names.length; j++) {
          const [p, q] = [names[i], names[j]];
          const nested = (own.has(p) && q === "sheet") || (own.has(q) && p === "sheet");
          if (!nested && overlaps(b[p], b[q])) clashes.push(`${p}/${q}`);
        }
      const outside = names.filter((k) => b[k].x < -0.5 || b[k].y < -0.5 || b[k].x + b[k].width > width + 0.5 || b[k].y + b[k].height > height + 0.5);
      return { b, missing: Object.keys(b).filter((k) => !b[k] && k !== "zoom"), clashes, outside };
    };

    // The data's credit is on the map above the Sheet at rest (Tucked on a phone): on screen, clear of the Sheet and the bar.
    const credit = await layout({});
    const data = (await boxes(page, { data: DATA_CREDIT })).data;
    check(`${size}: the data's credit is on screen above the Sheet at rest`, !!data && !overlaps(data, credit.b.sheet) && !overlaps(data, credit.b.bar) && data.y >= 0 && data.x + data.width <= width + 0.5, JSON.stringify(data));
    // At rest the airport: its title row with the counts, the tabs (a phone raises the Sheet to see them) and the time bar.
    if (!docked) await sheetTo(page, "half");
    const rest = await layout({ head: "[data-sheet-head]", tabs: "[role='tablist'][aria-label='Traffic']", time: "[data-time-bar]" });
    check(`${size}: every control is on screen`, rest.missing.length === 0 && rest.outside.length === 0, `missing: ${rest.missing.join(", ") || "none"}; outside: ${rest.outside.join(", ") || "none"}`);
    check(`${size}: nothing overlaps`, rest.clashes.length === 0, rest.clashes.join(", "));
    // The counts and the wind share the title row, so the tabs start under it.
    const head = rest.b.head;
    check(`${size}: the tabs start under the counts' row`, !!rest.b.tabs && !!head && rest.b.tabs.y >= head.y + head.height - 1, JSON.stringify({ tabs: rest.b.tabs?.y, head: head && head.y + head.height }));
    check(`${size}: the counts sit in the Sheet's title row`, /\d+ tracked/.test(await page.locator("[data-sheet-head]").first().innerText()));
    if (short) {
      // The counts sit in the title row of the panel at the right, which clears the top bar's airport picker; the
      // card and the tabs stand in that column, left of which the model is framed.
      check(`${size}: the counts' title row clears the top bar`, !!head && !overlaps(head, rest.b.bar), JSON.stringify({ head, bar: rest.b.bar }));
      check(`${size}: the card and the tabs stand in a column at the right, left of which the model is framed`, rest.b.sheet.x + rest.b.sheet.width >= width - 24 && rest.b.sheet.x >= width - 400 - 24 && rest.b.tabs.x >= rest.b.sheet.x, JSON.stringify(rest.b.sheet));
    }
    // The scrubber on a phone: the clock's zone sits under the time, so naming it leaves the scrubber its width (75 px
    // at 390 in light type, 67 in the night theme's wider type; the zone inline left it 50).
    if (width < 500) {
      const scrub = await page.locator("[data-sheet-foot] input[type='range']").boundingBox();
      check(`${size}: the scrubber keeps its width beside the zoned clock`, (scrub?.width ?? 0) >= 60, String(scrub?.width));
    }

    // The list open to its last row: the Sheet at Full on a phone, its rows shown, covering nothing of the chrome.
    if (!docked) await sheetTo(page, "full");
    const shownRows = await page.locator("#movements-rows li").evaluateAll((items) => {
      const body = document.querySelector("[data-sheet-body]").getBoundingClientRect();
      return items.filter((li) => li.getBoundingClientRect().top < body.bottom - 20).length;
    });
    const full = await layout({ list: "[data-sheet-body]", time: "[data-time-bar]" });
    check(`${size}: the open list shows rows and covers nothing`, shownRows > 0 && full.clashes.length === 0 && full.outside.length === 0, `${shownRows} rows; ${full.clashes.join(", ") || "no overlap"}; outside ${full.outside.join(", ") || "none"}`);
    // Expanded to every moving aircraft, the list grows inside the Sheet's body, which scrolls; Show fewer folds it back.
    const moreRows = page.getByRole("button", { name: /more moving/ });
    if (await moreRows.count()) {
      const before = await page.locator("#movements-rows").boundingBox();
      await moreRows.click();
      await sleep(400);
      const after = await page.locator("#movements-rows").boundingBox();
      const sheetAfter = await page.locator("[data-sheet]").boundingBox();
      check(`${size}: the expanded list grows inside the Sheet, which stays on screen`, !!before && !!after && after.height > before.height && sheetAfter.y >= 0 && sheetAfter.y + sheetAfter.height <= height + 0.5, `${before?.height} -> ${after?.height}`);
      await page.getByRole("button", { name: "Show fewer" }).click();
      await sleep(400);
      const folded = await page.locator("#movements-rows").boundingBox();
      check(`${size}: Show fewer folds the list back`, !!folded && !!before && Math.abs(folded.height - before.height) < 2, `${folded?.height} vs ${before?.height}`);
    }

    // A routed flight's card: a pick opens it at Half on a phone, and the whole card (Full, or docked) shows the route.
    await page.locator("#movements-list li button", { hasText: / (to|from) [A-Z]{3}/ }).first().click();
    await page.locator(CARD).waitFor({ timeout: 10_000 }).catch(() => {});
    if (!docked) check(`${size}: the card opens at Half, the route below the fold until raised`, await heightIs(page, "half"));
    if (!docked) await sheetTo(page, "full");
    check(`${size}: the card shows the route`, (await page.locator(`${CARD} [data-route]`).count()) === 1);
    const carded = await layout({ card: CARD, time: "[data-time-bar]" });
    check(`${size}: with the card open, every control is on screen and nothing overlaps`, carded.missing.length === 0 && carded.outside.length === 0 && carded.clashes.length === 0, `missing: ${carded.missing.join(", ") || "none"}; ${carded.clashes.join(", ")}; outside ${carded.outside.join(", ") || "none"}`);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    check(`${size}: no sideways scroll`, !wide);

    // The menu: filters, view, map style, the color key and the data's credit, on screen and clear of each other.
    await openMenu(page);
    const menu = await boxes(page, {
      filters: "button[aria-label^='Filters']",
      view: "[role='group'][aria-label='View']",
      themes: "[role='group'][aria-label='Map style']",
      legend: "[data-legend]",
    });
    // The menu's body scrolls: what is below its fold is reached by scrolling, so each is checked as scrolled to.
    const menuMissing = Object.keys(menu).filter((k) => !menu[k]);
    const menuClashes = [];
    const menuNames = Object.keys(menu).filter((k) => menu[k]);
    for (let i = 0; i < menuNames.length; i++) for (let j = i + 1; j < menuNames.length; j++) if (overlaps(menu[menuNames[i]], menu[menuNames[j]])) menuClashes.push(`${menuNames[i]}/${menuNames[j]}`);
    const offScreen = [];
    for (const [name, selector] of [["filters", "button[aria-label^='Filters']"], ["view", "[role='group'][aria-label='View']"], ["themes", "[role='group'][aria-label='Map style']"]]) {
      const box = await page.locator(selector).first().evaluate((el) => (el.scrollIntoView({ block: "nearest" }), el.getBoundingClientRect().toJSON()));
      if (box.x < -0.5 || box.x + box.width > width + 0.5 || box.y < -0.5 || box.y + box.height > height + 0.5) offScreen.push(name);
    }
    check(`${size}: the menu's controls are all there, reach the screen and do not overlap`, menuMissing.length === 0 && menuClashes.length === 0 && offScreen.length === 0, `missing: ${menuMissing.join(", ") || "none"}; ${menuClashes.join(", ")}; off screen: ${offScreen.join(", ") || "none"}`);
    // The map style is a group of the menu, which names the three styles: a press switches the style.
    const next = theme === "dark" ? "Light" : "Dark";
    await page.getByRole("group", { name: "Map style" }).getByRole("button", { name: next, exact: true }).evaluate((el) => el.click());
    await page.waitForFunction((t) => document.querySelector("main")?.dataset.theme === t, next.toLowerCase(), { timeout: 5_000 }).catch(() => {});
    check(`${size}: the menu's Map style switches the style`, (await page.locator("main").getAttribute("data-theme")) === next.toLowerCase());
    await closeMenu(page);
    // The camera: Escape lets go of the card, and the airport's Sheet holds the Camera group, which switches it.
    await page.keyboard.press("Escape");
    await page.locator(CARD).waitFor({ state: "detached", timeout: 5_000 }).catch(() => {});
    if (!docked) await sheetTo(page, "half");
    await page.getByRole("group", { name: "Camera" }).getByRole("button", { name: "Tower", exact: true }).evaluate((el) => el.click());
    await page.waitForFunction(() => document.querySelector("[role='group'][aria-label='Camera'] button[aria-pressed='true']")?.textContent?.trim() === "Tower", null, { timeout: 5_000 }).catch(() => {});
    check(`${size}: the Sheet's Camera group switches the camera`, (await page.getByRole("group", { name: "Camera" }).getByRole("button", { name: "Tower", exact: true }).getAttribute("aria-pressed")) === "true");
    await page.close();
  }

  // At 320 px, WCAG 1.4.10's reflow width, in each theme (the night theme's type is the widest): nothing runs off the
  // screen or overlaps, the top bar's three controls, the Sheet's title row with the counts and the wind, its tabs,
  // the card and the time bar, and in the menu the filters, view, map style, color key and the data's credit; the tabs
  // keep their wide names.
  for (const theme of ["light", "dark", "satellite"]) {
    const page = await browser.newPage({ viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true });
    await page.goto(`${BASE}/?fixture=1${theme === "light" ? "" : `&theme=${theme}`}`);
    await page.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
    await sleep(800);
    const placed = async (selectors) => {
      const b = await boxes(page, selectors);
      const names = Object.keys(b).filter((k) => b[k]);
      const clashes = [];
      for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) if (overlaps(b[names[i]], b[names[j]])) clashes.push(`${names[i]}/${names[j]}`);
      return { missing: Object.keys(b).filter((k) => !b[k]), clashes, outside: names.filter((k) => b[k].x < -0.5 || b[k].x + b[k].width > 320.5) };
    };
    // At rest (Tucked) the data's credit is on the map above the Sheet.
    const rest = await placed({ bar: "[data-top-bar]", sheet: "[data-sheet]", data: DATA_CREDIT });
    await sheetTo(page, "half");
    // The Sheet's parts are inside it, so they are checked against the top bar and each other.
    const airport = await placed({
      picker: "[data-top-bar] > :first-child",
      search: "[data-open-search]",
      menu: "[data-open-menu]",
      title: "[data-sheet-head] h2",
      counts: "[data-sheet-head] p",
      tabs: "[role='tablist'][aria-label='Traffic']",
      time: "[data-time-bar]",
    });
    const wind = /wind/.test(await page.locator("[data-sheet-head]").first().innerText());
    await page.locator("#movements-list li button").first().click();
    await page.locator(CARD).waitFor({ timeout: 10_000 }).catch(() => {});
    const card = await placed({ bar: "[data-top-bar]", card: CARD, time: "[data-time-bar]" });
    await page.keyboard.press("Escape");
    await page.locator(CARD).waitFor({ state: "detached", timeout: 5_000 }).catch(() => {});
    await openMenu(page);
    const menu = await placed({ filters: "button[aria-label^='Filters']", view: "[role='group'][aria-label='View']", themes: "[role='group'][aria-label='Map style']", legend: "[data-legend]" });
    await closeMenu(page);
    const all = [rest, airport, card, menu];
    const missing = all.flatMap((p) => p.missing);
    const outside = all.flatMap((p) => p.outside);
    const clashes = all.flatMap((p) => p.clashes);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    check(`320 ${theme}: every control is on screen, inside the width, and nothing overlaps`, missing.length === 0 && wind && outside.length === 0 && clashes.length === 0 && !wide, `missing: ${missing.join(", ") || "none"}${wind ? "" : ", wind"}; outside: ${outside.join(", ") || "none"}; ${clashes.join(", ")}${wide ? "; sideways scroll" : ""}`);
    const tab = (await page.locator("#column-tab-movements").innerText()).replace(/\s+/g, " ").trim();
    check(`320 ${theme}: the movements tab has its full name and count`, /^Movements \d+$/.test(tab), tab);
    await page.close();
  }


  // The suites of their own, each also run on its own; SMOKE_OWN=1 leaves them out, for this file's checks alone.
  if (OWN) throw new Done();

  // The longest airport names in that short window's title row, which the counts must not cover (scripts/smoke-title-row.mjs).
  await titleRowChecks({ browser, base: BASE, check });
  await titleRowPointerChecks({ browser, base: BASE, check });

  // Phones: every control on screen at every width and text size, the inputs' size, and the hidden map at rest (scripts/smoke-phone.mjs).
  await phoneChecks({ browser, base: BASE, check });

  // The graphics tier: its selector, what each tier spends, Auto's start and step down, and the work of a still frame by counts (scripts/smoke-graphics.mjs).
  await graphicsChecks({ browser, base: BASE, check });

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

  // The World map's labels: each from its own zoom, the callsigns, none over the Diorama or in the 3D cameras (scripts/smoke-map-labels.mjs).
  await mapLabelChecks({ browser, base: BASE, check });

  // The published procedures in the gate-to-gate journey, and the journey panel's "from" for a flight picked on the map (scripts/smoke-journey-procedures.mjs).
  await journeyProcedureChecks({ browser, base: BASE, check });

  // The journey under what the live feed brings that the recording does not: a hand into the airport already on show, a quiet transponder, a feed that loses the aircraft (scripts/smoke-journey-live.mjs).
  await journeyLiveChecks({ browser, base: BASE, check });

  // A small airport's runway, drawn clearly darker than its taxiways and the ground by day (scripts/smoke-runway-visible.mjs).
  await runwayVisibleChecks({ browser, base: BASE, check });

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

  // The header's airport picker with motion on: the map flies to the airport picked and lands there, never back to the one left (scripts/smoke-airport-pick.mjs).
  await airportPickChecks({ base: BASE, check });

  // Back, Escape and the address: each open layer an entry, closed by either, with the map, the address and a Journey where they were (scripts/smoke-back.mjs).
  await backChecks({ browser, base: BASE, check });
  await sheetChecks({ browser, base: BASE, check });
  // Criterion k: no control off the screen or under another, at every size, in each Theme and state (scripts/smoke-fit.mjs).
  await tallDockedChecks({ browser, base: BASE, check });
  await fitChecks({ browser, base: BASE, check });
} catch (error) {
  if (!(error instanceof Done)) check("smoke run completed", false, String(error));
} finally {
  await browser.close();
  server?.kill();
}

console.log(`\n${results.length - failures}/${results.length} checks passed`);
process.exit(failures ? 1 : 0);
