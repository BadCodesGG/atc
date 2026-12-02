import { journeyLines, metres } from "./journey-procedure";

/** A point of the way left in the air: [longitude, latitude, metres above sea level]. */
export type AloftPoint = [number, number, number];

/** The way left ahead of a followed flight at height, in the parts the map draws on the ground (journeyLines). */
export interface WayAloft {
  /** The published climb-out still ahead, from the aircraft, climbing as published and never below the aircraft. */
  climbOut: AloftPoint[];
  /** The estimate: level at the height it starts at, then down a DESCENT_DEG path to where it ends. */
  left: AloftPoint[];
  /** The published approach, at its own heights, never climbing. */
  approach: AloftPoint[];
}

/** The estimate comes down to the approach (or the field) on this path, degrees: the usual descent. */
export const DESCENT_DEG = 3;
const SLOPE = Math.tan((DESCENT_DEG * Math.PI) / 180);

const ground = (p: readonly number[]): [number, number] => [p[0], p[1]];

/** Each height no lower (`up`) or no higher than every one before it. */
function monotone(heights: number[], up: boolean): number[] {
  for (let i = 1; i < heights.length; i++) heights[i] = up ? Math.max(heights[i], heights[i - 1]) : Math.min(heights[i], heights[i - 1]);
  return heights;
}

/**
 * The estimate's line `line` from `from` metres up to `to`: level, then down DESCENT_DEG to its end, the top of the
 * descent a point of its own (a straight cut between the two points it falls between); straight down the whole way
 * when it is too short for the path.
 */
function descend(line: readonly [number, number][], from: number, to: number): AloftPoint[] {
  if (line.length < 2) return line.map(([lon, lat]) => [lon, lat, from]);
  const s = [0];
  for (let i = 1; i < line.length; i++) s.push(s[i - 1] + metres(line[i - 1], line[i]));
  const total = s.at(-1)!;
  const top = total - (from - to) / SLOPE;
  if (top <= 0 || total <= 0) return line.map(([lon, lat], i) => [lon, lat, total > 0 ? from + (to - from) * (s[i] / total) : to]);
  const out: AloftPoint[] = [];
  for (let i = 0; i < line.length; i++) {
    if (i > 0 && s[i - 1] < top && s[i] > top) {
      // Found by halving on the same measure as the line's length: a long straight leg is not even in degrees.
      const [a, b] = [line[i - 1], line[i]];
      const at = (u: number): [number, number] => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
      let [lo, hi] = [0, 1];
      for (let k = 0; k < 30; k++) {
        const mid = (lo + hi) / 2;
        if (s[i - 1] + metres(a, at(mid)) < top) lo = mid;
        else hi = mid;
      }
      out.push([...at((lo + hi) / 2), from]);
    }
    out.push([line[i][0], line[i][1], s[i] <= top ? from : to + (total - s[i]) * SLOPE]);
  }
  return out;
}

/**
 * The way left at height (CONTEXT.md, Journey; the En-route view draws it in the air): the same ground track the map
 * draws (journeyLines, so the card's miles and the line agree), with heights. The climb-out climbs as published from
 * the aircraft and never below it; the estimate holds the height it starts at (the aircraft's, or the climb-out's last)
 * and comes down a DESCENT_DEG path to the approach's first height or the field; the approach keeps its published
 * heights, never above the height before it. `climbOut` and `approach` carry heights above sea level, `destination`
 * the field's.
 */
export function wayAloft({
  aircraft,
  destination,
  climbOut,
  approach,
  onApproach,
}: {
  aircraft: AloftPoint;
  destination: AloftPoint;
  climbOut: readonly AloftPoint[];
  approach: readonly AloftPoint[];
  onApproach: boolean;
}): WayAloft {
  const lines = journeyLines(ground(aircraft), ground(destination), climbOut.map(ground), approach.map(ground), onApproach);
  const climbHeights = lines.climbOut.length ? monotone([aircraft[2], ...climbOut.map((p) => p[2])], true) : [];
  const out: AloftPoint[] = lines.climbOut.map(([lon, lat], i) => [lon, lat, climbHeights[i]]);
  const start = climbHeights.at(-1) ?? aircraft[2];
  // The approach runs on from where the estimate would start (the aircraft, or the climb-out's end) when it has none.
  const prepended = lines.approach.length === approach.length + 1;
  const approachHeights = monotone([start, ...approach.map((p) => p[2])], false);
  const down: AloftPoint[] = lines.approach.map(([lon, lat], i) => [lon, lat, approachHeights[prepended ? i : i + 1]]);
  const end = down[0]?.[2] ?? Math.min(start, destination[2]);
  return { climbOut: out, left: descend(lines.left, start, end), approach: down };
}
