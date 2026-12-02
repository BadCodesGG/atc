/**
 * Smoke check for the docked Sheet (ticket #18, moved there from the wide right-hand column): with a followed
 * flight's card over the airport's Movements / Pulse / Board panel, the two keep their own heights and the Sheet's
 * body scrolls as one, so the wheel over it reaches the last row of each tab, and the panel is no shorter with the
 * card than in the airport's own pane. Run at 1440x880, the window the squeeze was seen in. scripts/smoke.mjs runs it with the rest; on its own, against a server
 * already running:
 *
 *   SMOKE_URL=http://localhost:3182 node scripts/smoke-wide-column.mjs
 *
 * At Atlanta: `?fixture=1` holds no traffic at most airports (BTP, where the squeeze was seen, among them), and
 * Atlanta's recording opens with a flight selected, its card the full one this window has room for.
 */

import { launchChrome } from "./lib/chrome.mjs";

const SCROLLER = "[data-sheet='docked'] [data-sheet-body]";
const CARD = "section[aria-label^='Followed flight'], section[aria-label^='Selected flight']";
const PANEL = "section[aria-label='Traffic']";
/** The last row of each tab's list (Pulse is one block: its figures are its foot). */
const LAST = { movements: "#movements-rows > li:last-child", pulse: "[data-pulse] dl", board: "[data-board] > li:last-child, p[data-board]" };

/** The scroller's box and scroll, and the panel's height. */
const measure = (page) =>
  page.evaluate(
    ([scroller, panel]) => {
      const s = document.querySelector(scroller);
      const r = s.getBoundingClientRect();
      // A picked flight's card that is not followed has no traffic under it in the Diorama: no panel then.
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, scrollTop: s.scrollTop, scrollHeight: s.scrollHeight, clientHeight: s.clientHeight, panel: document.querySelector(panel)?.getBoundingClientRect().height ?? null };
    },
    [SCROLLER, PANEL],
  );

/**
 * Wheels over the column (a real wheel, so it is the pointer that scrolls it), `dy` a turn, until it is at
 * that end or has not moved for three turns (a dev server's long tasks can swallow one).
 */
async function wheelColumn(page, dy) {
  const box = await measure(page);
  await page.mouse.move((box.left + box.right) / 2, box.top + 120);
  let last = -1;
  let still = 0;
  for (let i = 0; i < 60 && still < 3; i++) {
    await page.mouse.wheel(0, dy);
    await page.waitForTimeout(150);
    const now = await measure(page);
    if (dy > 0 ? now.scrollTop + now.clientHeight >= now.scrollHeight - 2 : now.scrollTop === 0) return;
    still = now.scrollTop === last ? still + 1 : 0;
    last = now.scrollTop;
  }
}

/** Whether `selector`'s element is wholly inside `scroller`'s visible box (the Sheet's body unless told), and is what is under its own centre. */
const inView = (page, selector, scroller = SCROLLER) =>
  page.evaluate(
    ([sel, scroller]) => {
      const el = document.querySelector(sel);
      if (!el) return { ok: false, why: "no row" };
      const r = el.getBoundingClientRect();
      const s = document.querySelector(scroller).getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const ok = r.height > 0 && r.top >= s.top - 1 && r.bottom <= s.bottom + 1 && r.bottom <= window.innerHeight && !!hit && el.contains(hit);
      return { ok, row: [Math.round(r.top), Math.round(r.bottom)], column: [Math.round(s.top), Math.round(s.bottom)] };
    },
    [selector, scroller],
  );

export async function wideColumnChecks({ browser, base, check }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 880 } });
  await page.goto(`${base}/?fixture=1`);
  await page.locator("#movements-rows li").first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1000);

  // The panel's height for each tab in the airport's own pane, with no card.
  const alone = {};
  for (const tab of ["movements", "pulse", "board"]) {
    await page.locator(`#column-tab-${tab}`).click();
    await page.waitForTimeout(300);
    alone[tab] = (await measure(page)).panel;
  }
  await page.locator("#column-tab-movements").click();

  // A flight followed in the Diorama: its card, with the airport's traffic under it.
  await page.locator("#movements-rows button").first().click();
  await page.locator(`${CARD} [data-follow]`).first().waitFor({ timeout: 10_000 });
  await page.locator(`${CARD} [data-follow='off']`).first().click();
  await page.locator(PANEL).waitFor({ timeout: 10_000 });
  await page.waitForTimeout(1000);

  // The card and the panel are tall enough to run past the Sheet's foot: what the rest of the checks are about. The
  // Sheet's card is short (its title row is the Sheet's head, outside the body), so this is the Board, the longest tab.
  await page.locator("#column-tab-board").click();
  await page.waitForTimeout(300);
  const open = await measure(page);
  check("1440x880: with the followed flight's card over the traffic, the Sheet holds more than it shows, so it scrolls", open.scrollHeight > open.clientHeight + 40, JSON.stringify(open));
  await page.locator("#column-tab-movements").click();

  // The Sheet takes no clicks beside itself: left of the docked panel it is the map's.
  const through = await page.evaluate((scroller) => {
    const s = document.querySelector("[data-sheet='docked']").getBoundingClientRect();
    const hit = document.elementFromPoint(s.left - 6, (s.top + s.bottom) / 2);
    return { beside: hit ? (hit.closest(scroller) || hit.closest("[data-sheet]") ? "sheet" : hit.tagName) : null };
  }, SCROLLER);
  check("1440x880: beside the docked panel, the map, not the Sheet, is what a click finds", through.beside !== "sheet", JSON.stringify(through));

  for (const tab of ["movements", "pulse", "board"]) {
    await page.locator(`#column-tab-${tab}`).click();
    await page.waitForTimeout(300);
    const withCard = (await measure(page)).panel;
    check(`1440x880 ${tab}: the panel is no shorter under the card than in the airport's own pane`, withCard >= alone[tab] - 1, `${withCard} under the card, ${alone[tab]} alone`);

    // The wheel over the Sheet takes it to the panel's last row (a tab short enough to fit with the card shows it unscrolled).
    await wheelColumn(page, 400);
    const end = await measure(page);
    const last = await inView(page, LAST[tab]);
    const scrolls = end.scrollHeight > end.clientHeight;
    check(`1440x880 ${tab}: the wheel scrolls the Sheet to the end, and the last row shows whole`, (!scrolls || end.scrollTop > 0) && end.scrollTop + end.clientHeight >= end.scrollHeight - 2 && last.ok, JSON.stringify({ ...last, scrolls, scrollTop: end.scrollTop }));
    await wheelColumn(page, -400);
  }
  check("1440x880: the wheel scrolls back to the card", (await measure(page)).scrollTop === 0);

  // Every moving aircraft: the expanded list runs on in the same scroll, to its last row.
  await page.locator("#column-tab-movements").click();
  const more = page.getByRole("button", { name: /more moving/ });
  if (await more.count()) {
    await more.click();
    await page.waitForTimeout(400);
    await wheelColumn(page, 400);
    const last = await inView(page, LAST.movements);
    check("1440x880: every moving aircraft listed, the Sheet scrolls to the last of them", last.ok, JSON.stringify(last));

    // A flight picked from down the list brings its card back into view: the body back at its top, the flight's
    // title in the Sheet's head (which never scrolls) and shown whole in the Sheet.
    const row = page.locator(LAST.movements).locator("button");
    const callsign = (await row.locator("span.truncate").first().innerText()).split(" ")[0];
    await row.click();
    await page.waitForFunction(([sel, c]) => document.querySelector(sel)?.querySelector("h2")?.textContent === c, [CARD, callsign], { timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(300);
    const after = await measure(page).catch(() => null);
    const card = await inView(page, `${CARD} h2`, "[data-sheet='docked']");
    check("1440x880: a flight picked from the foot of the list scrolls the Sheet back to its card", !!after && after.scrollTop === 0 && card.ok, JSON.stringify({ scrollTop: after?.scrollTop, callsign, ...card }));
  }

  // Hidden, the panel covers nothing: the map takes the clicks where it stood.
  await page.locator("[data-sheet-hide]").click();
  await page.waitForTimeout(300);
  const below = await page.evaluate(() => {
    const hit = document.elementFromPoint(window.innerWidth - 60, window.innerHeight / 2);
    return { hit: hit?.tagName, inSheet: !!hit?.closest("[data-sheet]") };
  });
  check("1440x880: with the panel hidden, the map, not the Sheet, is what a click finds where it stood", !below.inSheet, JSON.stringify(below));
  await page.close();
}

// On its own: against a server already running.
if (process.argv[1] && process.argv[1].endsWith("smoke-wide-column.mjs")) {
  let failures = 0;
  let total = 0;
  const check = (name, ok, detail = "") => {
    total++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
    if (!ok) failures++;
  };
  const browser = await launchChrome({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  try {
    await wideColumnChecks({ browser, base: process.env.SMOKE_URL ?? "http://localhost:3128", check });
  } catch (error) {
    check("wide column run completed", false, String(error));
  } finally {
    await browser.close();
  }
  console.log(`\n${total - failures}/${total} checks passed`);
  process.exit(failures ? 1 : 0);
}
