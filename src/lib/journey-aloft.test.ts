import { describe, expect, it } from "vitest";
import { DESCENT_DEG, wayAloft } from "./journey-aloft";
import { journeyLines, metres } from "./journey-procedure";

const SLOPE = Math.tan((DESCENT_DEG * Math.PI) / 180);
const flat = (line: readonly (readonly number[])[]) => line.map(([lon, lat]) => [lon, lat]);
/** Metres along `line` to each of its points. */
const along = (line: readonly (readonly number[])[]) => {
  const out = [0];
  for (let i = 1; i < line.length; i++) out.push(out[i - 1] + metres(line[i - 1], line[i]));
  return out;
};

describe("wayAloft", () => {
  // At FL290 over north Georgia, bound for Charlotte (field 748 ft, 228 m), about 270 km away.
  const aircraft: [number, number, number] = [-83.0, 34.2, 8839];
  const field: [number, number, number] = [-80.9431, 35.214, 228];

  it("runs the straight estimate at the aircraft's height, then down a 3 degree path to the field", () => {
    const { left, climbOut, approach } = wayAloft({ aircraft, destination: field, climbOut: [], approach: [], onApproach: false });
    expect(climbOut).toEqual([]);
    expect(approach).toEqual([]);
    expect(left[0]).toEqual(aircraft);
    expect(left.at(-1)).toEqual(field);
    const s = along(left);
    const total = s.at(-1)!;
    const topOfDescent = total - (aircraft[2] - field[2]) / SLOPE;
    // The top of descent is a point of the line: level before it, 3 degrees down after it.
    // Cut on the straight line between two of the map's points: within metres of the path's own top over 270 km.
    const tod = s.findIndex((m) => Math.abs(m - topOfDescent) < 10);
    expect(tod).toBeGreaterThan(0);
    for (let i = 0; i <= tod; i++) expect(left[i][2]).toBeCloseTo(aircraft[2], 6);
    for (let i = tod + 1; i < left.length; i++) expect(left[i][2]).toBeCloseTo(field[2] + (total - s[i]) * SLOPE, 0);
  });

  it("draws the same ground track as the map's lines, so the card's miles and the line in the air agree", () => {
    const { left } = wayAloft({ aircraft, destination: field, climbOut: [], approach: [], onApproach: false });
    const ground = journeyLines([aircraft[0], aircraft[1]], [field[0], field[1]], [], []);
    // The top of descent is one point more, on the straight line between two of the map's.
    expect(Math.abs(along(left).at(-1)! - along(ground.left).at(-1)!)).toBeLessThan(10);
    for (const p of ground.left) expect(flat(left)).toContainEqual(p);
  });

  it("goes straight down to the field when it is too near for a 3 degree path", () => {
    const near: [number, number, number] = [-81.2, 35.1, 8839];
    const { left } = wayAloft({ aircraft: near, destination: field, climbOut: [], approach: [], onApproach: false });
    const s = along(left);
    expect(left).toHaveLength(2);
    expect(left[0][2]).toBe(near[2]);
    expect(left[1][2]).toBe(field[2]);
    expect((near[2] - field[2]) / s[1]).toBeGreaterThan(SLOPE);
  });

  it("descends the estimate to the published approach's first height, then flies the approach's own heights", () => {
    const approachLine: [number, number, number][] = [
      [-81.05, 35.0, 1500],
      [-80.97, 35.1, 900],
      [-80.95, 35.2, 240],
    ];
    const way = wayAloft({ aircraft, destination: field, climbOut: [], approach: approachLine, onApproach: false });
    expect(way.approach).toEqual(approachLine);
    expect(way.left[0]).toEqual(aircraft);
    expect(way.left.at(-1)).toEqual(approachLine[0]);
    const s = along(way.left);
    // Down at 3 degrees to the approach's first point.
    expect(way.left.at(-2)![2]).toBeCloseTo(1500 + (s.at(-1)! - s.at(-2)!) * SLOPE, 3);
    expect(way.left.every((p, i) => i === 0 || p[2] <= way.left[i - 1][2])).toBe(true);
  });

  it("never climbs toward a published height over the aircraft, nor anywhere along the approach", () => {
    const low: [number, number, number] = [-81.3, 34.9, 1200];
    const approachLine: [number, number, number][] = [
      [-81.05, 35.0, 1800],
      [-80.97, 35.1, 900],
      [-80.96, 35.15, 1000],
      [-80.95, 35.2, 240],
    ];
    const way = wayAloft({ aircraft: low, destination: field, climbOut: [], approach: approachLine, onApproach: false });
    expect(way.left.map((p) => p[2])).toEqual(way.left.map(() => 1200));
    expect(way.approach.map((p) => p[2])).toEqual([1200, 900, 900, 240]);
  });

  it("on the approach runs the approach on from the aircraft, at its height, with no estimate", () => {
    const on: [number, number, number] = [-80.98, 35.05, 1300];
    const approachLine: [number, number, number][] = [
      [-80.97, 35.1, 900],
      [-80.95, 35.2, 240],
    ];
    const way = wayAloft({ aircraft: on, destination: field, climbOut: [], approach: approachLine, onApproach: true });
    expect(way.left).toEqual([]);
    expect(way.approach).toEqual([on, ...approachLine]);
  });

  it("climbs the climb-out from the aircraft, never below it, and holds the estimate at the climb-out's last height", () => {
    const climbing: [number, number, number] = [-84.36, 33.65, 1000];
    const sid: [number, number, number][] = [
      [-84.3, 33.66, 900],
      [-84.2, 33.7, 2400],
      [-84.1, 33.75, 3600],
    ];
    const way = wayAloft({ aircraft: climbing, destination: field, climbOut: sid, approach: [], onApproach: false });
    expect(way.climbOut.map((p) => p[2])).toEqual([1000, 1000, 2400, 3600]);
    expect(way.left[0]).toEqual(sid.at(-1));
    expect(way.left[1][2]).toBe(3600);
  });
});
