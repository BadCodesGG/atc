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

/** Map left between the top bar (with any notice under it) and the Sheet at Full. */
const TOP_GAP_PX = 16;

/**
 * The heights on a screen `height` tall for a state whose Half needs `needs`, above a home bar of `inset`. `title` is
 * how tall the title row stands (more than Tucked has room for, where the reader's text is large), and `top` where
 * the top bar and what is under it end: Full stops short of it.
 */
export function sheetHeights(height: number, needs: number, { inset = 0, title = 0, top = 0 }: { inset?: number; title?: number; top?: number } = {}): Measures {
  const full = Math.max(0, height - Math.max(MAP_STRIP_PX, top + TOP_GAP_PX));
  const half = Math.min(full, Math.max(Math.min(Math.round(HALF_SHARE * height), needs + inset), title + inset));
  return { tucked: Math.min(half, Math.max(TUCKED_PX, title) + inset), half, full };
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

/** What a tap on empty map may let go of: whether a flight is picked, and whether it is the followed one. */
export interface TapFlight {
  picked: boolean;
  following: boolean;
}

/** What a tap may let go of, from the flight selected on the map and the one followed (by hex; null with none). */
export function tapFlightOf(selected: string | null, followed: string | null): TapFlight {
  return { picked: selected !== null, following: selected !== null && selected === followed };
}

/** A tap on empty map: a raised Sheet tucks; a Tucked one lets the picked flight go, unless it is followed. */
export function afterMapTap(height: Height, flight: TapFlight): { height: Height; deselect: boolean } {
  return { height: "tucked", deselect: height === "tucked" && flight.picked && !flight.following };
}

/** The height the Sheet shows under search or the menu, which stand at their own until dragged (`OPENS_AT`): null closes them, at Tucked. */
export function overHeight(settled: Height): Height | null {
  return settled === "tucked" ? null : settled;
}

/** A flight picked, on the map or from a list: Half, whatever the Sheet was, so its card and the map both show. */
export const PICKED: Height = "half";

/** An En-route camera picked: a 3D one tucks the Sheet. */
export function tuckFor3D(height: Height, camera: EnRouteCamera): Height {
  return camera === "map" ? height : "tucked";
}

/** A screen's size in CSS pixels. */
export interface Screen {
  width: number;
  height: number;
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Where the Sheet stands, written only as it settles: every camera reads this, never the panel's own box, which a drag moves. */
export interface SheetFrame {
  /** Docked at the right, on every screen but a phone held upright. */
  docked: boolean;
  /** Docked and hidden. */
  hidden: boolean;
  height: Height;
  measures: Measures;
  /** The docked panel's left edge. */
  left: number;
  /** Where the top bar, with any notice under it, ends. */
  top: number;
}

/** What the Sheet covers of a screen; null while it is hidden. */
export function covered(frame: SheetFrame, screen: Screen): Box | null {
  if (frame.docked) return frame.hidden ? null : { left: frame.left, top: 0, right: screen.width, bottom: screen.height };
  return { left: 0, top: screen.height - frame.measures[frame.height], right: screen.width, bottom: screen.height };
}

/** The strip of map the Sheet leaves: between the top bar and the Sheet at the bottom of a phone (at Full, which covers the view, the strip Half leaves), and beside the docked panel. */
export function freeStrip(frame: SheetFrame, screen: Screen): Box {
  const over = covered(frame.height === "full" ? { ...frame, height: "half" } : frame, screen);
  const strip = { left: 0, top: frame.top, right: screen.width, bottom: screen.height };
  if (!over) return strip;
  return frame.docked ? { ...strip, right: over.left } : { ...strip, bottom: Math.max(frame.top, over.top) };
}
