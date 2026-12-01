import type { Height } from "./sheet";

/**
 * The layers open over the map and their entries in the browser's history: one entry each, so Back and Escape
 * close the one on top. Pure; what is open is the page's, and an entry holds only how many were open when it was
 * made (stamp). The router drops other code's state from the entry it is on when it refreshes or navigates, so
 * the page stamps the entry it is on again before it pushes another: an entry Back returns to always has its depth.
 */

export interface Layers {
  /** Search or the menu, over the Sheet: one at a time, one entry. */
  over: "search" | "menu" | null;
  /** A picked flight's card (not the featured flight's, which nobody opened). */
  card: boolean;
  height: Height;
}

export type Layer = "height" | "card" | "search" | "menu";

/** Nothing open: what leaves the site on Back. */
export const BASE: Layers = { over: null, card: false, height: "tucked" };

/** The layers open, the top one last: search or the menu closes before the card, and the card before the height. */
export function layersOf(l: Layers): Layer[] {
  const open: Layer[] = [];
  if (l.height !== "tucked") open.push("height");
  if (l.card) open.push("card");
  if (l.over) open.push(l.over);
  return open;
}

export const top = (l: Layers): Layer | null => layersOf(l).at(-1) ?? null;
export const depthOf = (l: Layers): number => layersOf(l).length;

/** What a change made on the page asks of the history: the depths to push entries for, or how many to go back. Neither when one layer took another's place. */
export function change(from: Layers, to: Layers): { push: number[]; back: number } {
  const before = depthOf(from);
  const after = depthOf(to);
  return { push: Array.from({ length: Math.max(0, after - before) }, (_, i) => before + i + 1), back: Math.max(0, before - after) };
}

function withoutTop(l: Layers): Layers {
  switch (top(l)) {
    case "search":
    case "menu":
      return { ...l, over: null };
    case "card":
      return { ...l, card: false };
    case "height":
      return { ...l, height: "tucked" };
    default:
      return l;
  }
}

/**
 * The layers once the history has arrived at an entry of `depth` (null when it has none): the top ones are closed
 * down to it. Forward opens nothing again, and an entry without a depth closes nothing.
 */
export function arrive(l: Layers, depth: number | null): Layers {
  let left = l;
  while (depth !== null && depthOf(left) > depth) left = withoutTop(left);
  return left;
}

/** What Escape does: closes the layer Back would; with none, returns a Diorama camera to Orbit; else nothing (it never leaves the site). */
export function escape(l: Layers, dioramaCamera: boolean): { do: "close"; to: Layers } | { do: "orbit" } | { do: "nothing" } {
  if (top(l)) return { do: "close", to: withoutTop(l) };
  return dioramaCamera ? { do: "orbit" } : { do: "nothing" };
}

const KEY = "atcLayers";

/** An entry's state with the depth in it, whatever else it has kept. */
export function stamp(state: unknown, depth: number): Record<string, unknown> {
  return { ...(state as Record<string, unknown> | null), [KEY]: depth };
}

/** The depth in an entry's state, or null with none. */
stamp.read = (state: unknown): number | null => {
  const depth = (state as Record<string, unknown> | null)?.[KEY];
  return typeof depth === "number" && Number.isInteger(depth) && depth >= 0 ? depth : null;
};
