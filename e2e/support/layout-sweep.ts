import type { Page } from "@playwright/test";
import { poll } from "./app";

/**
 * The layout sweep the chrome and graphics specs share (from scripts/smoke-phone.mjs and scripts/smoke-graphics.mjs,
 * both deleted): the phone sizes and Themes, what of the chrome is off the screen, under another or under 44 px, and
 * the graphics menu's surface and choices. Each in-page function is handed to page.evaluate as a function (never a
 * string to waitForFunction: the app's CSP has no 'unsafe-eval').
 */

export const THEMES = ["light", "dark", "satellite"] as const;
export type Theme = (typeof THEMES)[number];

const WIDTHS = [280, 320, 344, 360, 390, 412, 440];
export const HEIGHT = 844;

export interface Size {
  width: number;
  /** The root font size, percent. */
  percent: number;
}

/** Every width at the normal root font size, and from 320 up with it enlarged (a stand-in for a reader's larger text). */
export const SIZES: Size[] = WIDTHS.flatMap((width) => (width < 320 ? [100] : [100, 130, 150]).map((percent) => ({ width, percent })));

/**
 * In the page: what of the chrome is off the screen, and which controls are under 44 px. Bounding boxes, not
 * scrollWidth, which cannot grow here (body and main clip). Inside a list that scrolls only the sides are held, and
 * text cut with an ellipsis is judged by the element that cuts it. Not judged: the model and its labels, the map's
 * canvas, and (for the 44 px) the map's own credit button. With `closed` (nothing open over the page), each control
 * is also what a tap at its middle finds.
 */
export const sweep = (closed: boolean): string[] => {
  const out = new Set<string>();
  const name = (el: Element) => `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") || el.id || el.textContent || "").trim().slice(0, 28)}"`;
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
    if (closed && el.matches("button, select, input") && !scrolls && !(el as HTMLButtonElement).disabled) {
      const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
      if (!hit || !el.contains(hit)) out.add(`${name(el)} is under ${hit ? name(hit) : "nothing"}`);
    }
  }
  return [...out];
};

/** The page at `size`: its width and root font size, once the chrome has been laid out for them. */
export async function setSize(page: Page, { width, percent }: Size, height = HEIGHT): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.evaluate((p) => document.documentElement.style.setProperty("font-size", `${p}%`), percent);
  // Laid out for it: the page's own width and root font size in force, and every control where it was a frame ago
  // (the page answers a resize in a frame of its own, which software GL can be slow to draw).
  let last = "";
  await poll(
    async () => {
      const now = await page.evaluate(
        ({ w, p }) =>
          new Promise<string>((done) =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                if (innerWidth !== w || document.documentElement.style.fontSize !== `${p}%`) return done("");
                done([...document.querySelectorAll("main button, main input, [data-sheet]")].map((el) => { const r = el.getBoundingClientRect(); return `${r.left|0},${r.top|0},${r.width|0},${r.height|0}`; }).join(";"));
              }),
            ),
          ),
        { w: width, p: percent },
      );
      const same = now !== "" && now === last;
      last = now;
      return same;
    },
    Boolean,
    { timeout: 10_000, every: 50, what: `the page laid out at ${width} px and ${percent}%` },
  );
}

/**
 * The surface behind the open menu's choices, as it was opened (before anything scrolls it): that it is the Sheet,
 * and is not faded. The menu's foot fades its rows, not the surface behind them: what the menu covers would show
 * through. `more` says whether the menu holds more than it shows, with the fade on: nothing is proved of the fade
 * where it does not.
 */
export const menuSurface = (): { off: string[]; more: boolean } => {
  const firstPainted = (el: Element | null) => {
    while (el && getComputedStyle(el).backgroundColor === "rgba(0, 0, 0, 0)") el = el.parentElement;
    return el;
  };
  const masked = (el: Element) => {
    const style = getComputedStyle(el);
    return [style.maskImage, style.webkitMaskImage].some((m) => m && m !== "none");
  };
  const off: string[] = [];
  const group = document.querySelector("[role='group'][aria-label='Graphics']");
  const surface = firstPainted(group);
  if (!surface) off.push("the menu has no surface behind its choices");
  else if (!surface.matches("[data-sheet]")) off.push(`the surface is ${surface.tagName.toLowerCase()} "${surface.id}", not the Sheet`);
  if (surface && masked(surface)) off.push("the menu's own surface is faded");
  const list = group?.closest("[data-more-below]");
  return { off, more: !!list && list.scrollHeight > list.clientHeight + 2 && masked(list) };
};

/** The four choices as they stand in an open menu: each scrolled to, on the screen, 44 px or more, and not cut. */
export const choicesOff = (): string[] => {
  const off: string[] = [];
  const buttons = [...document.querySelectorAll("[role='group'][aria-label='Graphics'] button")];
  if (buttons.length !== 4) off.push(`${buttons.length} choices`);
  for (const b of buttons) {
    b.scrollIntoView({ block: "nearest" });
    const r = b.getBoundingClientRect();
    const name = (b.textContent ?? "").trim();
    if (r.left < -0.5 || r.right > innerWidth + 0.5 || r.top < -0.5 || r.bottom > innerHeight + 0.5) off.push(`${name} at ${Math.round(r.left)},${Math.round(r.top)}..${Math.round(r.right)},${Math.round(r.bottom)}`);
    if (r.width < 43.5 || r.height < 43.5) off.push(`${name} only ${Math.round(r.width)}x${Math.round(r.height)}`);
    if (b.scrollWidth > b.clientWidth + 1) off.push(`${name} holds ${b.scrollWidth} in ${b.clientWidth}`);
    const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    if (!hit || !b.contains(hit)) off.push(`${name} is covered`);
  }
  return off;
};
