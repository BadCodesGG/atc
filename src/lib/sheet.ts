import type { EnRouteCamera } from "./globe/en-route";

/**
 * The Sheet's height rules (CONTEXT.md): where it stands, and where what the reader does takes it. Pure: the page
 * hands in what it measured and what was done, and sets the height it is given.
 */

export type Height = "tucked" | "half" | "full";

/** Lowest first. */
export const HEIGHTS: readonly Height[] = ["tucked", "half", "full"];

/** The height the Sheet has when the page opens, on a phone. */
export const START: Height = "tucked";

/** Each height in CSS pixels, from the foot of the screen. */
export type Measures = Record<Height, number>;

/** Tucked: the handle and one title row. */
const TUCKED_PX = 100;
/** Half shows what its state needs, up to this much of the screen. */
const HALF_SHARE = 0.56;
/** The strip of map above the Sheet at Full. */
const MAP_STRIP_PX = 100;

/** The heights on a screen `height` tall for a state whose Half needs `needs`, above a home bar of `inset`. */
export function sheetHeights(height: number, needs: number, inset = 0): Measures {
  const full = Math.max(0, height - MAP_STRIP_PX);
  const half = Math.min(full, Math.round(HALF_SHARE * height), needs + inset);
  return { tucked: Math.min(half, TUCKED_PX + inset), half, full };
}

/** The height the handle's button goes to: up a step, and from Full back down to Tucked. */
export function cycle(height: Height): Height {
  return HEIGHTS[(HEIGHTS.indexOf(height) + 1) % HEIGHTS.length];
}

/** A flick is over within this long and has moved this far, and is judged by its direction alone. */
const FLICK_MS = 250;
const FLICK_MIN_PX = 30;
const FLICK_MAX_PX = 200;

/** Where a drag leaves the Sheet, which stood at `from` pixels (at `height`) and is let go at `to` after `ms`: one step for a flick, else the nearest height. */
export function dragEnd(height: Height, at: Measures, from: number, to: number, ms: number): Height {
  const moved = to - from;
  if (ms < FLICK_MS && Math.abs(moved) >= FLICK_MIN_PX && Math.abs(moved) <= FLICK_MAX_PX) {
    const step = HEIGHTS.indexOf(height) + Math.sign(moved);
    return HEIGHTS[Math.max(0, Math.min(HEIGHTS.length - 1, step))];
  }
  return HEIGHTS.reduce((best, h) => (Math.abs(at[h] - to) < Math.abs(at[best] - to) ? h : best));
}

/** Whether a drag on the Sheet's body, `down` pixels so far (up negative), moves the Sheet; otherwise its list scrolls. Below Full it always does; at Full only a pull down from the top of the list. */
export function atListTop(height: Height, scrollTop: number, down: number): boolean {
  return height !== "full" || (scrollTop <= 0 && down > 0);
}

/** A tap on empty map: a raised Sheet tucks; a Tucked one lets the picked flight go, unless it is followed. */
export function afterMapTap(height: Height, flight: { picked: boolean; following: boolean }): { height: Height; deselect: boolean } {
  return { height: "tucked", deselect: height === "tucked" && flight.picked && !flight.following };
}

/** A flight picked, on the map or from a list: Half, whatever the Sheet was, so its card and the map both show. */
export function raiseForPick(_height: Height): Height {
  return "half";
}

/** An En-route camera picked: a 3D one tucks the Sheet. */
export function tuckFor3D(height: Height, camera: EnRouteCamera): Height {
  return camera === "map" ? height : "tucked";
}

/** Search open over the Sheet, and the height to give back. */
export interface SearchOpen {
  height: Height;
  earlier: Height;
}

export const openSearch = (height: Height): SearchOpen => ({ height: "full", earlier: height });
export const closeSearch = (open: SearchOpen): Height => open.earlier;
