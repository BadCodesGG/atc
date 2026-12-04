import type { Page } from "@playwright/test";
import { expect, test } from "../support/test";
import { CARD, closeMenu, heightIs, isDocked, openMenu, sheetTo } from "../../scripts/lib/sheet.mjs";
import { type Box, boxes, clashesOf, DATA_CREDIT, LOADED, overlaps } from "./smoke-helpers";
import { settled, steady } from "../support/app";

/**
 * A phone and a short landscape window, and 320 px reflow, ported from scripts/smoke.mjs (as it was at ee508ba) lines 1083-1211 and
 * 1213-1260. A phone, and a short landscape window, which docks the Sheet at the right: the top bar, the Sheet (its
 * title row, tabs, card and time bar) and the menu's controls are all on screen and nothing overlaps, at rest and
 * with the card of a routed flight (the tallest card) open. At 320 px, WCAG 1.4.10's reflow width, in each theme:
 * nothing runs off the screen or overlaps, and the tabs keep their wide names. One test per size and theme.
 */

// The smoke's library default: an action on a control that never comes fails in 30 s, not at the test's timeout.
test.use({ actionTimeout: 30_000 });

/** An element's box, or null when it is not there within five seconds. */
const boxOf = (page: Page, selector: string): Promise<Box | null> =>
  page
    .locator(selector)
    .first()
    .boundingBox({ timeout: 5_000 })
    .catch(() => null);

const LAYOUTS: [number, number, "light" | "dark"][] = [
  [390, 844, "light"],
  [390, 844, "dark"],
  [800, 494, "light"],
  [800, 494, "dark"],
];

for (const [width, height, theme] of LAYOUTS) {
  const size = `${width}x${height}${theme === "dark" ? " dark" : ""}`;
  const short = height < 640;

  test.describe(`the layout at ${size}`, () => {
    test.use({ viewport: { width, height }, isMobile: width < 500, hasTouch: width < 500 });

    test(`${size}: the Sheet, its card and the menu are on screen and apart`, async ({ app, page }) => {
      await app.open(`fixture=1${theme === "dark" ? "&theme=dark" : ""}`);
      await page.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
      await settled(page);
      const docked = await isDocked(page);
      expect.soft(docked, `${size}: ${short ? "a short landscape window docks the Sheet at the right" : "a phone holds the Sheet at its foot"}`).toBe(short);
      // The traffic starts folded: a phone's Sheet Tucked to its title row; docked, the tabs show under it.
      {
        const name = `${size}: the traffic panel starts folded to its tabs`;
        if (short) expect.soft(await page.locator("[role='tablist'][aria-label='Traffic']").isVisible(), name).toBe(true);
        else expect.soft(await page.locator("[data-sheet]").getAttribute("data-height"), name).toBe("tucked");
      }

      /** Boxes of what is on screen, and which of them overlap; the Sheet's own parts lie inside it and are checked against the rest. */
      const layout = async (inSheet: Record<string, string>) => {
        const selectors: Record<string, string> = { bar: "[data-top-bar]", sheet: "[data-sheet]", ...(docked ? { zoom: "[role='group'][aria-label='Zoom']" } : {}), ...inSheet };
        const b = await boxes(page, selectors);
        const names = Object.keys(b).filter((k) => b[k]);
        const own = new Set(Object.keys(inSheet));
        const clashes = clashesOf(b, (p, q) => (own.has(p) && q === "sheet") || (own.has(q) && p === "sheet"));
        const outside = names.filter((k) => b[k]!.x < -0.5 || b[k]!.y < -0.5 || b[k]!.x + b[k]!.width > width + 0.5 || b[k]!.y + b[k]!.height > height + 0.5);
        return { b, missing: Object.keys(b).filter((k) => !b[k] && k !== "zoom"), clashes, outside };
      };

      // The data's credit is on the map above the Sheet at rest (Tucked on a phone): on screen, clear of the Sheet and the bar.
      const credit = await layout({});
      const data = (await boxes(page, { data: DATA_CREDIT })).data;
      {
        const name = `${size}: the data's credit is on screen above the Sheet at rest (${JSON.stringify(data)})`;
        expect.soft(data, name).not.toBeNull();
        expect.soft(credit.b.sheet, `${name}: the Sheet`).not.toBeNull();
        expect.soft(credit.b.bar, `${name}: the top bar`).not.toBeNull();
        if (data) {
          if (credit.b.sheet) expect.soft(overlaps(data, credit.b.sheet), `${name}: clear of the Sheet`).toBe(false);
          if (credit.b.bar) expect.soft(overlaps(data, credit.b.bar), `${name}: clear of the top bar`).toBe(false);
          expect.soft(data.y, name).toBeGreaterThanOrEqual(0);
          expect.soft(data.x + data.width, name).toBeLessThanOrEqual(width + 0.5);
        }
      }

      // At rest the airport: its title row with the counts, the tabs (a phone raises the Sheet to see them) and the time bar.
      if (!docked) await sheetTo(page, "half");
      const rest = await layout({ head: "[data-sheet-head]", tabs: "[role='tablist'][aria-label='Traffic']", time: "[data-time-bar]" });
      {
        const name = `${size}: every control is on screen`;
        expect.soft(rest.missing, `${name}: missing`).toEqual([]);
        expect.soft(rest.outside, `${name}: outside`).toEqual([]);
      }
      expect.soft(rest.clashes, `${size}: nothing overlaps`).toEqual([]);
      // The counts and the wind share the title row, so the tabs start under it.
      const head = rest.b.head;
      {
        const name = `${size}: the tabs start under the counts' row (${JSON.stringify({ tabs: rest.b.tabs?.y, head: head && head.y + head.height })})`;
        expect.soft(rest.b.tabs, name).not.toBeNull();
        expect.soft(head, name).not.toBeNull();
        if (rest.b.tabs && head) expect.soft(rest.b.tabs.y, name).toBeGreaterThanOrEqual(head.y + head.height - 1);
      }
      expect.soft(await page.locator("[data-sheet-head]").first().innerText({ timeout: 5_000 }).catch(() => ""), `${size}: the counts sit in the Sheet's title row`).toMatch(/\d+ tracked/);
      if (short) {
        // The counts sit in the title row of the panel at the right, which clears the top bar's airport picker; the
        // card and the tabs stand in that column, left of which the model is framed.
        {
          const name = `${size}: the counts' title row clears the top bar (${JSON.stringify({ head, bar: rest.b.bar })})`;
          expect.soft(head, name).not.toBeNull();
          if (head && rest.b.bar) expect.soft(overlaps(head, rest.b.bar), name).toBe(false);
        }
        {
          const sheet = rest.b.sheet;
          const name = `${size}: the card and the tabs stand in a column at the right, left of which the model is framed (${JSON.stringify(sheet)})`;
          expect.soft(sheet, name).not.toBeNull();
          expect.soft(rest.b.tabs, name).not.toBeNull();
          if (sheet) {
            expect.soft(sheet.x + sheet.width, name).toBeGreaterThanOrEqual(width - 24);
            expect.soft(sheet.x, name).toBeGreaterThanOrEqual(width - 400 - 24);
            if (rest.b.tabs) expect.soft(rest.b.tabs.x, name).toBeGreaterThanOrEqual(sheet.x);
          }
        }
      }
      // The scrubber on a phone: the clock's zone sits under the time, so naming it leaves the scrubber its width (75 px
      // at 390 in light type, 67 in the night theme's wider type; the zone inline left it 50).
      if (width < 500) {
        const scrub = await boxOf(page, "[data-sheet-foot] input[type='range']");
        expect.soft(scrub?.width ?? 0, `${size}: the scrubber keeps its width beside the zoned clock`).toBeGreaterThanOrEqual(60);
      }

      // The list open to its last row: the Sheet at Full on a phone, its rows shown, covering nothing of the chrome.
      if (!docked) await sheetTo(page, "full");
      const shownRows = await page.locator("#movements-rows li").evaluateAll((items) => {
        const body = document.querySelector("[data-sheet-body]")!.getBoundingClientRect();
        return items.filter((li) => li.getBoundingClientRect().top < body.bottom - 20).length;
      });
      const full = await layout({ list: "[data-sheet-body]", time: "[data-time-bar]" });
      {
        const name = `${size}: the open list shows rows and covers nothing`;
        expect.soft(shownRows, `${name}: rows shown`).toBeGreaterThan(0);
        expect.soft(full.clashes, `${name}: overlapping`).toEqual([]);
        expect.soft(full.outside, `${name}: outside`).toEqual([]);
      }
      // Expanded to every moving aircraft, the list grows inside the Sheet's body, which scrolls; Show fewer folds it back.
      const moreRows = page.getByRole("button", { name: /more moving/ });
      // The fixture always has more moving aircraft than the folded list shows, so the checks below always run.
      expect.soft(await moreRows.count(), `${size}: the list offers more moving aircraft`).toBeGreaterThan(0);
      if (await moreRows.count()) {
        const before = await boxOf(page, "#movements-rows");
        await moreRows.click();
        const after = await steady(() => boxOf(page, "#movements-rows"), "the expanded list to hold still");
        const sheetAfter = await boxOf(page, "[data-sheet]");
        {
          const name = `${size}: the expanded list grows inside the Sheet, which stays on screen (${before?.height} -> ${after?.height})`;
          expect.soft(before, name).not.toBeNull();
          expect.soft(after, name).not.toBeNull();
          expect.soft(sheetAfter, name).not.toBeNull();
          if (before && after) expect.soft(after.height, name).toBeGreaterThan(before.height);
          if (sheetAfter) {
            expect.soft(sheetAfter.y, name).toBeGreaterThanOrEqual(0);
            expect.soft(sheetAfter.y + sheetAfter.height, name).toBeLessThanOrEqual(height + 0.5);
          }
        }
        await page.getByRole("button", { name: "Show fewer" }).click();
        const folded = await steady(() => boxOf(page, "#movements-rows"), "the folded list to hold still");
        {
          const name = `${size}: Show fewer folds the list back (${folded?.height} vs ${before?.height})`;
          expect.soft(folded, name).not.toBeNull();
          if (folded && before) expect.soft(Math.abs(folded.height - before.height), name).toBeLessThan(2);
        }
      }

      // A routed flight's card: a pick opens it at Half on a phone, and the whole card (Full, or docked) shows the route.
      await page.locator("#movements-list li button", { hasText: / (to|from) [A-Z]{3}/ }).first().click({ timeout: 30_000 });
      await page.locator(CARD).first().waitFor({ timeout: 10_000 }).catch(() => {});
      if (!docked) expect.soft(await heightIs(page, "half"), `${size}: the card opens at Half, the route below the fold until raised`).toBe(true);
      if (!docked) await sheetTo(page, "full");
      expect.soft(await page.locator(`${CARD} [data-route]`).count(), `${size}: the card shows the route`).toBe(1);
      const carded = await layout({ card: CARD, time: "[data-time-bar]" });
      {
        const name = `${size}: with the card open, every control is on screen and nothing overlaps`;
        expect.soft(carded.missing, `${name}: missing`).toEqual([]);
        expect.soft(carded.outside, `${name}: outside`).toEqual([]);
        expect.soft(carded.clashes, `${name}: overlapping`).toEqual([]);
      }
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), `${size}: no sideways scroll`).toBe(false);

      // The menu: filters, view, map style, the color key and the data's credit, on screen and clear of each other.
      await openMenu(page);
      const menu: Record<string, Box | null> = await boxes(page, {
        filters: "button[aria-label^='Filters']",
        view: "[role='group'][aria-label='View']",
        themes: "[role='group'][aria-label='Map style']",
        legend: "[data-legend]",
      });
      // The menu's body scrolls: what is below its fold is reached by scrolling, so each is checked as scrolled to.
      const offScreen: string[] = [];
      for (const [name, selector] of [
        ["filters", "button[aria-label^='Filters']"],
        ["view", "[role='group'][aria-label='View']"],
        ["themes", "[role='group'][aria-label='Map style']"],
      ]) {
        const box = await page
          .locator(selector)
          .first()
          .evaluate((el) => (el.scrollIntoView({ block: "nearest" }), el.getBoundingClientRect().toJSON() as Box), undefined, { timeout: 5_000 })
          .catch(() => null);
        if (!box || box.x < -0.5 || box.x + box.width > width + 0.5 || box.y < -0.5 || box.y + box.height > height + 0.5) offScreen.push(name);
      }
      {
        const name = `${size}: the menu's controls are all there, reach the screen and do not overlap`;
        expect.soft(Object.keys(menu).filter((k) => !menu[k]), `${name}: missing`).toEqual([]);
        expect.soft(clashesOf(menu), `${name}: overlapping`).toEqual([]);
        expect.soft(offScreen, `${name}: off screen`).toEqual([]);
      }
      // The map style is a group of the menu, which names the three styles: a press switches the style.
      const next = theme === "dark" ? "Light" : "Dark";
      await page
        .getByRole("group", { name: "Map style" })
        .getByRole("button", { name: next, exact: true })
        .evaluate((el) => (el as HTMLElement).click(), undefined, { timeout: 30_000 });
      await expect.soft(page.locator("main"), `${size}: the menu's Map style switches the style`).toHaveAttribute("data-theme", next.toLowerCase(), { timeout: 5_000 });
      await closeMenu(page);
      // The camera: Escape lets go of the card, and the airport's Sheet holds the Camera group, which switches it.
      await page.keyboard.press("Escape");
      await page.locator(CARD).first().waitFor({ state: "detached", timeout: 5_000 }).catch(() => {});
      if (!docked) await sheetTo(page, "half");
      const tower = page.getByRole("group", { name: "Camera" }).getByRole("button", { name: "Tower", exact: true });
      await tower.evaluate((el) => (el as HTMLElement).click(), undefined, { timeout: 30_000 });
      await expect.soft(tower, `${size}: the Sheet's Camera group switches the camera`).toHaveAttribute("aria-pressed", "true", { timeout: 5_000 });
    });
  });
}

for (const theme of ["light", "dark", "satellite"]) {
  test.describe(`the layout at 320 px, ${theme}`, () => {
    test.use({ viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true });

    test(`320 ${theme}: every control is on screen, inside the width, and nothing overlaps; the tabs keep their names`, async ({ app, page }) => {
      await app.open(`fixture=1${theme === "light" ? "" : `&theme=${theme}`}`);
      await page.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
      await settled(page);
      const placed = async (selectors: Record<string, string>) => {
        const b: Record<string, Box | null> = await boxes(page, selectors);
        const names = Object.keys(b).filter((k) => b[k]);
        return { missing: Object.keys(b).filter((k) => !b[k]), clashes: clashesOf(b), outside: names.filter((k) => b[k]!.x < -0.5 || b[k]!.x + b[k]!.width > 320.5) };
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
      const wind = /wind/.test(await page.locator("[data-sheet-head]").first().innerText({ timeout: 5_000 }).catch(() => ""));
      await page.locator("#movements-list li button").first().click({ timeout: 30_000 });
      await page.locator(CARD).first().waitFor({ timeout: 10_000 }).catch(() => {});
      const card = await placed({ bar: "[data-top-bar]", card: CARD, time: "[data-time-bar]" });
      await page.keyboard.press("Escape");
      await page.locator(CARD).first().waitFor({ state: "detached", timeout: 5_000 }).catch(() => {});
      await openMenu(page);
      const menu = await placed({ filters: "button[aria-label^='Filters']", view: "[role='group'][aria-label='View']", themes: "[role='group'][aria-label='Map style']", legend: "[data-legend]" });
      await closeMenu(page);
      const all = { rest, airport, card, menu };
      const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      {
        const name = `320 ${theme}: every control is on screen, inside the width, and nothing overlaps`;
        for (const [part, p] of Object.entries(all)) {
          expect.soft(p.missing, `${name}: missing (${part})`).toEqual([]);
          expect.soft(p.outside, `${name}: outside (${part})`).toEqual([]);
          expect.soft(p.clashes, `${name}: overlapping (${part})`).toEqual([]);
        }
        expect.soft(wind, `${name}: the wind in the title row`).toBe(true);
        expect.soft(wide, `${name}: sideways scroll`).toBe(false);
      }
      const tab = (await page.locator("#column-tab-movements").innerText({ timeout: 5_000 }).catch(() => "")).replace(/\s+/g, " ").trim();
      expect.soft(tab, `320 ${theme}: the movements tab has its full name and count`).toMatch(/^Movements \d+$/);
    });
  });
}
