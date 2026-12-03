import type { Page } from "@playwright/test";
import { THEMES } from "../../scripts/lib/sizes.mjs";
import { expect, test } from "../support/test";
import { openMenu, sheetTo } from "./chrome";

/**
 * The radius rule (style/consistent-radius, globals.css): every corner comes from one scale, the --radius-* tokens;
 * floating panels (the Sheet, the top bar, the notice, popovers) are lg; every control (buttons, segmented controls,
 * chips, icon buttons) is a pill or a circle. The static check (src/app/radius.test.ts) reads the source; this reads
 * what the browser computes, at a phone's size and a desktop's, in every Theme, with the menu and its filters open.
 */

/** In the page: the scale as the browser has it, and every corner that is off it, every panel not at lg, every control not a pill. */
const audit = () => {
  const root = getComputedStyle(document.documentElement);
  const px = (v: string) => parseFloat(v);
  const scale = ["xs", "sm", "md", "lg"].map((s) => px(root.getPropertyValue(`--radius-${s}`)));
  const lg = px(root.getPropertyValue("--radius-lg"));
  const name = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""} "${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 24)}"`;
  const corners = (el: Element) => {
    const s = getComputedStyle(el);
    return [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomRightRadius, s.borderBottomLeftRadius].map(px);
  };
  const pill = (el: Element) => {
    const r = el.getBoundingClientRect();
    return corners(el).every((c) => c >= Math.min(r.width, r.height) / 2 - 0.5);
  };
  const off: string[] = [];
  for (const el of document.querySelectorAll("main *")) {
    if (el.closest(".maplibregl-map, [role='application'], svg") || !el.checkVisibility()) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    for (const c of corners(el)) if (c > 0 && !scale.some((s) => Math.abs(c - s) < 0.5) && !pill(el)) off.push(`${name(el)} ${c}px`);
  }
  const panels: string[] = [];
  for (const el of document.querySelectorAll("[data-sheet], [data-top-bar], [data-notice]")) {
    if (!el.checkVisibility()) continue;
    // The Sheet at a phone's foot is rounded at its top only.
    const [tl, tr] = corners(el);
    if (Math.abs(tl - lg) > 0.5 || Math.abs(tr - lg) > 0.5) panels.push(`${name(el)} ${tl}/${tr}px`);
  }
  const controls: string[] = [];
  const CONTROLS = ["[data-top-bar] button", "[data-my-location]", "[data-time-bar] button", "[role='group'][aria-label='Map style'] button", "[role='group'][aria-label='Graphics'] button", "[role='group'][aria-label='Camera'] button", "section[aria-label='Filters'] button[aria-pressed]", "[data-sheet-hide]", "[data-sheet-show]"];
  for (const el of document.querySelectorAll(CONTROLS.join(", "))) if (el.checkVisibility() && el.getBoundingClientRect().width > 2 && !pill(el)) controls.push(`${name(el)} ${corners(el).join("/")}px`);
  return { scale, off: [...new Set(off)].slice(0, 8), panels, controls: controls.slice(0, 8), seen: document.querySelectorAll(CONTROLS.join(", ")).length };
};

async function check(page: Page, what: string) {
  const a = await page.evaluate(audit);
  expect.soft(a.scale, "the scale is xs 4, sm 8, md 12, lg 28").toEqual([4, 8, 12, 28]);
  expect.soft(a.off, `${what}: every corner is a step of the scale or a pill`).toEqual([]);
  expect.soft(a.panels, `${what}: floating panels are lg`).toEqual([]);
  expect.soft(a.seen, `${what}: controls were found to judge`).toBeGreaterThan(5);
  expect.soft(a.controls, `${what}: every control is a pill or a circle`).toEqual([]);
}

for (const [size, viewport] of [["390x844", { width: 390, height: 844 }], ["1440x900", { width: 1440, height: 900 }]] as const) {
  for (const theme of THEMES) {
    test.describe(`corners at ${size}, ${theme}`, () => {
      test.use({ viewport });
      test("the airport, the Sheet raised, the menu and its filters open, and the World map", async ({ app, page }) => {
        await app.open(`fixture=1${theme === "light" ? "" : `&theme=${theme}`}`, { hold: false });
        await app.waitForDiorama();
        await sheetTo(page, "full");
        await check(page, "the airport");
        await openMenu(page);
        await page.locator("section[aria-label='Menu'] button[aria-label^='Filters']").click();
        await check(page, "the menu and its filters");
        // A new load: the same address with only a #map= added would move the map under the Diorama, not show it.
        await page.goto("about:blank");
        await app.open(`fixture=1${theme === "light" ? "" : `&theme=${theme}`}`, { hash: "#map=7/33.6/-84.4", hold: false });
        await app.waitForMap();
        await check(page, "the World map");
      });
    });
  }
}
