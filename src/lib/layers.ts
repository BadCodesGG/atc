import { type Height, PICKED } from "./sheet";

/**
 * The layers open over the map and their entries in the browser's history: one entry each (but a link's card, which has none), so Back and Escape
 * close the one on top. Pure; what is open is the page's, and an entry holds only how many were open when it was
 * made (stamp). The router drops other code's state from the entry it is on when it refreshes or navigates, so
 * the page stamps the entry it is on again before it pushes another: an entry Back returns to always has its depth.
 */

export interface Layers {
  /** Search or the menu, over the Sheet: one at a time, one entry. */
  over: "search" | "menu" | null;
  /** The card of a flight the reader picked (cardOf). */
  card: boolean;
  /** The card of the flight the page's own link named: open before the reader did anything, so it has no entry, and Back leaves the site as it would without it. */
  link: boolean;
  /** The Sheet's own height, under whatever is over it (shownHeight). */
  height: Height;
  /** Overhead (My location's list), over the height and under a card picked from it: one entry. */
  overhead: boolean;
}

export type Layer = "link" | "height" | "overhead" | "card" | "search" | "menu";

/** Nothing open: what leaves the site on Back. */
export const BASE: Layers = { over: null, card: false, link: false, height: "tucked", overhead: false };

/** The layers open, the top one last: search or the menu closes before the card, the card before Overhead, Overhead before the height, and a link's card last. */
export function layersOf(l: Layers): Layer[] {
  const open: Layer[] = [];
  if (l.link) open.push("link");
  if (l.height !== "tucked") open.push("height");
  if (l.overhead) open.push("overhead");
  if (l.card) open.push("card");
  if (l.over) open.push(l.over);
  return open;
}

export const top = (l: Layers): Layer | null => layersOf(l).at(-1) ?? null;
/** The entries the layers have: one each, but for a link's card. */
export const depthOf = (l: Layers): number => layersOf(l).filter((layer) => layer !== "link").length;

/** What going from an entry of one depth to layers of another asks of the history: the depths to push entries for, or how many to go back. */
export function steps(before: number, after: number): { push: number[]; back: number } {
  return { push: Array.from({ length: Math.max(0, after - before) }, (_, i) => before + i + 1), back: Math.max(0, before - after) };
}

/** What a change made on the page asks of the history. Nothing when one layer took another's place. */
export const change = (from: Layers, to: Layers) => steps(depthOf(from), depthOf(to));

/** The height the Sheet shows: search takes it Full and the menu Half, and its own comes back as they close. */
export function shownHeight(l: Layers): Height {
  if (l.over === "search") return "full";
  return l.over === "menu" ? "half" : l.height;
}

/** The layers once the reader has picked a flight, on the map or from a list: its card, at Half whatever the Sheet was, so the map shows the flight too. */
export const withPick = (l: Layers): Layers => ({ ...l, over: null, card: true, link: false, height: PICKED });

/** A card as a layer: a pick's, a link's, or none. */
export type CardLayer = Pick<Layers, "card" | "link">;

/**
 * Which card a view's flight has, as a layer: none with nothing picked (the featured flight's, which nobody opened),
 * nor for a followed flight's, which Back and Escape never end; a link's own; or a pick's.
 */
export function cardOf({ pick, linked, followed }: { pick: string | null; linked: string | null; followed: string | null }): CardLayer {
  const open = pick !== null && pick !== followed;
  return { card: open && pick !== linked, link: open && pick === linked };
}

function withoutTop(l: Layers): Layers {
  switch (top(l)) {
    case "search":
    case "menu":
      return { ...l, over: null };
    case "card":
      return { ...l, card: false };
    case "overhead":
      return { ...l, overhead: false };
    case "link":
      return { ...l, link: false };
    case "height":
      return { ...l, height: "tucked" };
    default:
      return l;
  }
}

/**
 * The layers once the history has arrived at an entry of `depth` (null when it has none): the top ones are closed
 * down to it. Forward opens nothing again (the entry is then deeper than the layers, and steps says how far to go
 * back), and an entry without a depth closes nothing.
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
