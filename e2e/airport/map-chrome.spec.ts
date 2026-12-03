import { expect, test } from "../support/test";
import { isDocked, sheetTo } from "../../scripts/lib/sheet.mjs";
import { type Box, boxes, DATA_CREDIT, overlaps } from "./smoke-helpers";
import { settled } from "../support/app";

/**
 * The World map's chrome, ported from scripts/smoke.mjs (as it was at ee508ba) lines 781-837: on the map (`#map=` opens on it) the
 * Diorama's chrome (the flight card, the counts, the camera modes, the replay) goes, and what stays covers neither
 * the map's middle nor its credit line. Light and night: the night theme's wider type is what once pushed the map
 * style onto the view buttons. One test per size; the smoke's "console stays clean" is the `consoleProblems`
 * fixture's list, asserted under its name (and again by the fixture at the test's end).
 */

// The smoke's library default: an action on a control that never comes fails in 30 s, not at the test's timeout.
test.use({ actionTimeout: 30_000 });

const SIZES: [number, number, "light" | "dark"][] = [
  [1440, 900, "light"],
  [390, 844, "light"],
  [390, 844, "dark"],
  [800, 494, "light"],
  [800, 494, "dark"],
];

/** What the Diorama shows and the map must not: the flight card, the counts list, the camera modes, the legend, the replay. */
const GONE = ["section[aria-label^='Selected flight']", "#column-tab-movements", "[role='group'][aria-label='Camera']", "#atc-camera", "main > ul", "main input[type='range']"];

for (const [width, height, theme] of SIZES) {
  const size = `${width}x${height}${theme === "dark" ? " dark" : ""}`;

  test.describe(`the World map's chrome at ${size}`, () => {
    test.use({ viewport: { width, height }, isMobile: width < 500, hasTouch: width < 500 });

    test(`${size} on the map: the Diorama's chrome goes, and what stays is on screen, apart and clear of the middle`, async ({ app, page, consoleProblems }) => {
      await app.open(`fixture=1${theme === "dark" ? "&theme=dark" : ""}`, { hash: "#map=6.5/33.5/-84.4" });
      // The smoke went on without the map; held here as a check of its own, so a red says the map never showed.
      await expect.soft(page.locator("main[data-on-map]"), `${size} on the map: the World map shows`).toBeAttached({ timeout: 30_000 });
      await page.locator(".maplibregl-ctrl-attrib").waitFor({ timeout: 30_000 }).catch(() => {});
      await settled(page);

      const gone: Record<string, boolean> = {};
      for (const sel of GONE) gone[sel] = await page.locator(sel).first().isVisible().catch(() => false);
      expect.soft(gone, `${size} on the map: no flight card, counts list, camera modes, legend or replay`).toEqual(Object.fromEntries(GONE.map((sel) => [sel, false])));

      // The map's chrome is the top bar (the picker, search and the menu, which holds the radar, filters, view and map
      // style), the Sheet with the time bar at its foot, the zoom buttons where the Sheet is docked, and the credits.
      const docked = await isDocked(page);
      // A phone's Sheet rests Tucked, its foot (the time bar) shown from Half: the time bar is checked there.
      if (!docked) {
        await sheetTo(page, "half");
        const raised = await boxes(page, { bar: "[data-top-bar]", time: "[data-time-bar]" });
        const name = `${size} on the map: at Half the time bar is on screen, clear of the top bar`;
        expect.soft(raised.time, name).not.toBeNull();
        expect.soft(raised.bar, name).not.toBeNull();
        if (raised.time && raised.bar) {
          expect.soft(overlaps(raised.time, raised.bar), `${name} (${JSON.stringify(raised)})`).toBe(false);
          expect.soft(raised.time.y + raised.time.height, name).toBeLessThanOrEqual(height + 0.5);
        }
        await sheetTo(page, "tucked");
      }

      const selectors: Record<string, string> = {
        bar: "[data-top-bar]",
        search: "[data-open-search]",
        menu: "[data-open-menu]",
        ...(docked ? { zoom: "[role='group'][aria-label='Zoom']", time: "[data-time-bar]" } : {}),
        credit: ".maplibregl-ctrl-attrib",
        data: DATA_CREDIT,
      };
      const b: Record<string, Box | null> = await boxes(page, selectors);
      const sheet = await page.locator("[data-sheet]").boundingBox();
      const names = Object.keys(b).filter((k) => b[k]);
      // The search and menu buttons are in the bar, and the time bar in the Sheet: those pairs are meant to overlap.
      const within = new Set(["bar/search", "bar/menu"]);
      const clashes: string[] = [];
      for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) if (!within.has(`${names[i]}/${names[j]}`) && overlaps(b[names[i]]!, b[names[j]]!)) clashes.push(`${names[i]}/${names[j]}`);
      for (const name of names.filter((n) => n !== "time")) if (sheet && overlaps(b[name]!, sheet)) clashes.push(`${name}/sheet`);
      const outside = names.filter((n) => !(b[n]!.x >= 0 && b[n]!.y >= 0 && b[n]!.x + b[n]!.width <= width + 0.5 && b[n]!.y + b[n]!.height <= height + 0.5));
      {
        const name = `${size} on the map: the controls and the credit are all on screen and nothing overlaps`;
        expect.soft(Object.keys(b).filter((k) => !b[k]), `${name}: missing`).toEqual([]);
        expect.soft(outside, `${name}: off screen`).toEqual([]);
        expect.soft(clashes, `${name}: overlapping`).toEqual([]);
      }

      // The map's middle is clear: nothing but the top bar above it, nothing but the Sheet (Tucked) or, beside the
      // docked panel, the zoom buttons below it.
      const top = b.bar ? b.bar.y + b.bar.height : NaN;
      const below = docked ? b.zoom : sheet;
      const clear = below ? below.y - top : NaN;
      if (width < 1280) expect.soft(clear, `${size} on the map: the chrome leaves most of the height clear (${Math.round(clear)} px of ${height})`).toBeGreaterThanOrEqual(height * 0.45);
      expect.soft([...consoleProblems], `${size} on the map: console stays clean`).toEqual([]);
    });
  });
}
