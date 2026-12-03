/**
 * The phone sizes the smokes and the e2e chrome specs sweep, and the sweep itself: what of the chrome is off the
 * screen, under another or under 44 px. Moved here from scripts/smoke-phone.mjs when it was ported
 * (e2e/chrome/phone-*.spec.ts), so smoke-graphics.mjs and the specs share one sweep.
 */

import { sleep } from "./page.mjs";

export const THEMES = ["light", "dark", "satellite"];
export const WIDTHS = [280, 320, 344, 360, 390, 412, 440];
export const HEIGHT = 844;
/** Every width at the normal root font size, and from 320 up with it enlarged (a stand-in for a reader's larger text). */
export const SIZES = WIDTHS.flatMap((width) => (width < 320 ? [100] : [100, 130, 150]).map((percent) => ({ width, percent })));

/**
 * In the page: what of the chrome is off the screen, and which controls are under 44 px. Bounding boxes, not
 * scrollWidth, which cannot grow here (body and main clip). Inside a list that scrolls only the sides are held, and
 * text cut with an ellipsis is judged by the element that cuts it. Not judged: the model and its labels, the map's
 * canvas, and (for the 44 px) the map's own credit button.
 *
 * @param {boolean} closed nothing is open over the page: each control is also what a tap at its middle finds.
 * @returns {string[]}
 */
export const sweep = (closed) => {
  const out = new Set();
  const name = (el) => `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") || el.id || el.textContent || "").trim().slice(0, 28)}"`;
  for (const el of document.querySelectorAll("main *")) {
    if (el.closest(".scene-label, .maplibregl-canvas-container, [role='application'], svg, .sr-only") || el.matches("option")) continue;
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 2 || r.height <= 2) continue;
    let scrolls = false;
    let cut = false;
    for (let p = el.parentElement; p && p.tagName !== "MAIN"; p = p.parentElement) {
      const style = getComputedStyle(p);
      if (/auto|scroll/.test(style.overflowY)) scrolls = true;
      if (style.textOverflow === "ellipsis") cut = true;
    }
    if (cut) continue;
    if (r.left < -0.5 || r.right > innerWidth + 0.5) out.add(`${name(el)} across ${Math.round(r.left)}..${Math.round(r.right)} of ${innerWidth}`);
    else if (!scrolls && (r.top < -0.5 || r.bottom > innerHeight + 0.5)) out.add(`${name(el)} down ${Math.round(r.top)}..${Math.round(r.bottom)} of ${innerHeight}`);
    if (el.matches("button, select, input:not([type='range']), [role='option']") && !el.closest(".maplibregl-map") && (r.width < 43.5 || r.height < 43.5)) out.add(`${name(el)} only ${Math.round(r.width)}x${Math.round(r.height)}`);
    // A control's words stay on it: its text runs past its box with nothing to cut it.
    if (el.matches("button") && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === "visible") out.add(`${name(el)} holds ${el.scrollWidth} in ${el.clientWidth}`);
    // With nothing open over the page, each control is what a tap at its middle finds: on screen, and not under another.
    if (closed && el.matches("button, select, input") && !scrolls && !el.disabled) {
      const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
      if (!hit || !el.contains(hit)) out.add(`${name(el)} is under ${hit ? name(hit) : "nothing"}`);
    }
  }
  return [...out];
};

/**
 * The page at `size`: its width and root font size, once the chrome has been laid out for them.
 *
 * @param {import("playwright").Page} page
 * @param {{ width: number, percent: number }} size
 * @param {number} [height]
 */
export async function setSize(page, { width, percent }, height = HEIGHT) {
  await page.setViewportSize({ width, height });
  await page.evaluate((p) => document.documentElement.style.setProperty("font-size", `${p}%`), percent);
  await sleep(200);
  // Measured again in a frame of the page's, which software GL can be slow to draw.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}
