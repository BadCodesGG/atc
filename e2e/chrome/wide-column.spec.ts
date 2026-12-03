import type { Page } from "@playwright/test";
import { expect, test } from "../support/test";
import { settled, steady } from "./chrome";

/**
 * The docked Sheet (ticket #18): with a followed flight's card over the airport's Movements / Pulse / Board panel,
 * the two keep their own heights and the Sheet's body scrolls as one, so the wheel over it reaches the last row of
 * each tab, and the panel is no shorter with the card than in the airport's own pane. At 1440x880, the window the
 * squeeze was seen in, at Atlanta (the fixture's busiest recording). Ported from scripts/smoke-wide-column.mjs.
 */

const SCROLLER = "[data-sheet='docked'] [data-sheet-body]";
const CARD = "section[aria-label^='Followed flight'], section[aria-label^='Selected flight']";
const PANEL = "section[aria-label='Traffic']";
/** The last row of each tab's list (Pulse is one block: its figures are its foot). */
const LAST = { movements: "#movements-rows > li:last-child", pulse: "[data-pulse] dl", board: "[data-board] > li:last-child, p[data-board]" } as const;
const TABS = ["movements", "pulse", "board"] as const;

interface Measure {
  top: number;
  bottom: number;
  left: number;
  right: number;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  panel: number | null;
}

/** The scroller's box and scroll, and the panel's height. */
const measure = (page: Page): Promise<Measure> =>
  page.evaluate(
    ([scroller, panel]) => {
      const s = document.querySelector(scroller)!;
      const r = s.getBoundingClientRect();
      // A picked flight's card that is not followed has no traffic under it in the Diorama: no panel then.
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, scrollTop: s.scrollTop, scrollHeight: s.scrollHeight, clientHeight: s.clientHeight, panel: document.querySelector(panel)?.getBoundingClientRect().height ?? null };
    },
    [SCROLLER, PANEL],
  );

/** Wheels over the column (a real wheel), `dy` a turn, until it is at that end or has not moved for three turns. */
async function wheelColumn(page: Page, dy: number): Promise<void> {
  const box = await measure(page);
  await page.mouse.move((box.left + box.right) / 2, box.top + 120);
  let last = -1;
  let still = 0;
  for (let i = 0; i < 60 && still < 3; i++) {
    await page.mouse.wheel(0, dy);
    await steady(async () => (await measure(page)).scrollTop, "the column's scroll after a turn of the wheel", { every: 60 });
    const now = await measure(page);
    if (dy > 0 ? now.scrollTop + now.clientHeight >= now.scrollHeight - 2 : now.scrollTop === 0) return;
    still = now.scrollTop === last ? still + 1 : 0;
    last = now.scrollTop;
  }
}

/** Whether `selector`'s element is wholly inside `scroller`'s visible box, and is what is under its own centre. */
const inView = (page: Page, selector: string, scroller = SCROLLER) =>
  page.evaluate(
    ([sel, scroller]) => {
      const el = document.querySelector(sel);
      if (!el) return { ok: false, why: "no row" };
      const r = el.getBoundingClientRect();
      const s = document.querySelector(scroller)!.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const ok = r.height > 0 && r.top >= s.top - 1 && r.bottom <= s.bottom + 1 && r.bottom <= window.innerHeight && !!hit && el.contains(hit);
      return { ok, row: [Math.round(r.top), Math.round(r.bottom)], column: [Math.round(s.top), Math.round(s.bottom)] };
    },
    [selector, scroller],
  );

test.use({ viewport: { width: 1440, height: 880 } });

test("1440x880: the docked Sheet holds a followed flight's card over its traffic, and scrolls as one", async ({ app, page }) => {
  test.setTimeout(300_000);
  await app.open("fixture=1", { hold: false });
  await page.locator("#movements-rows li").first().waitFor({ timeout: 60_000 });
  await settled(page, 30_000);

  // The panel's height for each tab in the airport's own pane, with no card.
  const alone: Record<string, number | null> = {};
  for (const tab of TABS) {
    await page.locator(`#column-tab-${tab}`).click();
    await settled(page);
    alone[tab] = (await measure(page)).panel;
  }
  await page.locator("#column-tab-movements").click();

  // A flight followed in the Diorama: its card, with the airport's traffic under it.
  await page.locator("#movements-rows button").first().click();
  await page.locator(`${CARD} [data-follow]`).first().waitFor({ timeout: 10_000 });
  await page.locator(`${CARD} [data-follow='off']`).first().click();
  await page.locator(PANEL).waitFor({ timeout: 10_000 });
  await settled(page, 30_000);

  // The card and the panel run past the Sheet's foot: the Board, the longest tab.
  await page.locator("#column-tab-board").click();
  await settled(page);
  const open = await measure(page);
  expect.soft(open.scrollHeight, `with the followed flight's card over the traffic, the Sheet holds more than it shows, so it scrolls: ${JSON.stringify(open)}`).toBeGreaterThan(open.clientHeight + 40);
  await page.locator("#column-tab-movements").click();

  // The Sheet takes no clicks beside itself: left of the docked panel it is the map's.
  const through = await page.evaluate((scroller) => {
    const s = document.querySelector("[data-sheet='docked']")!.getBoundingClientRect();
    const hit = document.elementFromPoint(s.left - 6, (s.top + s.bottom) / 2);
    return { beside: hit ? (hit.closest(scroller) || hit.closest("[data-sheet]") ? "sheet" : hit.tagName) : null };
  }, SCROLLER);
  expect.soft(through.beside, "beside the docked panel, the map, not the Sheet, is what a click finds").not.toBe("sheet");

  for (const tab of TABS) {
    await page.locator(`#column-tab-${tab}`).click();
    await settled(page);
    const withCard = (await measure(page)).panel ?? 0;
    expect.soft(withCard, `${tab}: the panel is no shorter under the card (${withCard}) than in the airport's own pane (${alone[tab]})`).toBeGreaterThanOrEqual((alone[tab] ?? Infinity) - 1);

    // The wheel over the Sheet takes it to the panel's last row (a tab short enough to fit with the card shows it unscrolled).
    await wheelColumn(page, 400);
    const end = await measure(page);
    const last = await inView(page, LAST[tab]);
    const scrolls = end.scrollHeight > end.clientHeight;
    expect.soft((!scrolls || end.scrollTop > 0) && end.scrollTop + end.clientHeight >= end.scrollHeight - 2 && last.ok, `${tab}: the wheel scrolls the Sheet to the end, and the last row shows whole: ${JSON.stringify({ ...last, scrolls, scrollTop: end.scrollTop })}`).toBe(true);
    await wheelColumn(page, -400);
  }
  expect.soft((await measure(page)).scrollTop, "the wheel scrolls back to the card").toBe(0);

  // Every moving aircraft: the expanded list runs on in the same scroll, to its last row.
  await page.locator("#column-tab-movements").click();
  const more = page.getByRole("button", { name: /more moving/ });
  // Atlanta's recording has more moving than the list shows folded: the check below is not optional.
  await expect(more, "the movements fold some moving aircraft away").toHaveCount(1);
  await more.click();
  await settled(page);
  await wheelColumn(page, 400);
  const lastRow = await inView(page, LAST.movements);
  expect.soft(lastRow.ok, `every moving aircraft listed, the Sheet scrolls to the last of them: ${JSON.stringify(lastRow)}`).toBe(true);

  // A flight picked from down the list brings its card back into view: the body at its top, the flight's title in the Sheet's head.
  const row = page.locator(LAST.movements).locator("button");
  const callsign = (await row.locator("span.truncate").first().innerText()).split(" ")[0];
  await row.click();
  await expect(page.locator(CARD).locator("h2").first(), "the picked flight's card").toHaveText(callsign, { timeout: 10_000 });
  await settled(page);
  const after = await measure(page);
  const card = await inView(page, `${CARD} h2`, "[data-sheet='docked']");
  expect.soft(after.scrollTop === 0 && card.ok, `a flight picked from the foot of the list scrolls the Sheet back to its card: ${JSON.stringify({ scrollTop: after.scrollTop, callsign, ...card })}`).toBe(true);

  // Hidden, the panel covers nothing: the map takes the clicks where it stood.
  await page.locator("[data-sheet-hide]").click();
  await settled(page);
  const below = await page.evaluate(() => {
    const hit = document.elementFromPoint(window.innerWidth - 60, window.innerHeight / 2);
    return { hit: hit?.tagName, inSheet: !!hit?.closest("[data-sheet]") };
  });
  expect.soft(below.inSheet, `with the panel hidden, the map, not the Sheet, is what a click finds where it stood: ${JSON.stringify(below)}`).toBe(false);
});
