import { describe, expect, it } from "vitest";
import { EN_ROUTE_LAYER } from "./en-route-layer";
import { metres } from "../journey-procedure";
import { ABOVE_WAY_ALOFT, mercator, PARTS, pieces, rgba, ribbon, screenAlong, wayColours } from "./way-aloft-layer";
import { PALETTES } from "./map-style";
import { THEMES } from "../scene/theme";

const CIRCUMFERENCE_M = 2 * Math.PI * 6_371_008.8;

describe("mercator", () => {
  it("is MapLibre's Web Mercator, its heights in the same units at the point's latitude", () => {
    expect(mercator([0, 0, 0])).toEqual([0.5, 0.5, 0]);
    expect(mercator([-180, 0, 1000])[0]).toBe(0);
    expect(mercator([0, 0, 1000])[2]).toBeCloseTo(1000 / CIRCUMFERENCE_M, 15);
    expect(mercator([0, 60, 1000])[2]).toBeCloseTo(2000 / CIRCUMFERENCE_M, 15);
    // North is up the world: a smaller y.
    expect(mercator([0, 34, 0])[1]).toBeLessThan(0.5);
  });
});

describe("ribbon", () => {
  const way = {
    climbOut: [] as [number, number, number][],
    left: [
      [-83, 34.2, 8839],
      [-82, 34.6, 8839],
      [-81.05, 35, 1500],
    ] as [number, number, number][],
    approach: [
      [-81.05, 35, 1500],
      [-80.95, 35.2, 240],
    ] as [number, number, number][],
  };

  it("is anchored at the aircraft, in metres there, every point twice (a side each) and two triangles a piece, the parts unjoined", () => {
    const r = ribbon(way)!;
    expect(r.anchor).toEqual(mercator(way.left[0]));
    expect(r.points[0].at).toEqual([0, 0, 0]);
    const left = r.points.filter((p) => p.part === "left").length;
    const approach = r.points.length - left;
    expect(left).toBe(pieces(way.left, 0).length);
    expect(approach).toBe(pieces(way.approach, metres(way.left[0], way.left[1]) + metres(way.left[1], way.left[2])).length);
    expect(r.points.map((p) => p.part)).toEqual([...Array(left).fill("left"), ...Array(approach).fill("approach")]);
    expect(r.vertices.length).toBe(r.points.length * 2 * 11);
    expect(r.indices.length).toBe((left - 1 + approach - 1) * 6);
    // No triangle takes vertices from two parts.
    for (let t = 0; t < r.indices.length; t += 3) {
      const tri = [...r.indices.slice(t, t + 3)];
      expect(tri.every((v) => v < 2 * left) || tri.every((v) => v >= 2 * left)).toBe(true);
    }
    // Heights in the aircraft's metres (Mercator's z is up), as MapLibre's world has them: a metre at 35 degrees north is
    // longer in Mercator than one at 34.2, so the approach's first point is not quite 1500 - 8839 under the aircraft.
    const cos = (deg: number) => Math.cos((deg * Math.PI) / 180);
    expect(r.points[left].at[2]).toBeCloseTo((1500 * cos(34.2)) / cos(35) - 8839, 3);
    // Its sides: one each way of the line.
    expect([r.vertices[9], r.vertices[11 + 9]]).toEqual([-1, 1]);
  });

  it("starts at the climb-out when there is one, and is nothing with no line", () => {
    const climbing = { climbOut: [[-84.3, 33.65, 1000], [-84.2, 33.7, 2400]] as [number, number, number][], left: way.left, approach: [] };
    expect(ribbon(climbing)!.anchor).toEqual(mercator(climbing.climbOut[0]));
    expect(ribbon({ climbOut: [], left: [], approach: [] })).toBeNull();
    expect(ribbon({ climbOut: [], left: [[-83, 34, 1]], approach: [] })).toBeNull();
  });
});

describe("the way's colours", () => {
  it("are Map's: the estimate in the followed flight's dot colour, the climb-out departing, the approach arriving, the casing's halo", () => {
    expect(wayColours("dark")).toEqual({ parts: { left: PALETTES.dark.dot, climbOut: THEMES.dark.aircraft.departing, approach: THEMES.dark.aircraft.arriving }, halo: PALETTES.dark.halo });
    expect(PARTS).toEqual(["left", "climbOut", "approach"]);
  });

  it("read a hex colour or an rgba() one, the halo of Satellite", () => {
    expect(rgba("#ff8000")).toEqual([1, 128 / 255, 0, 1]);
    expect(rgba("rgba(0,0,0,0.55)")).toEqual([0, 0, 0, 0.55]);
  });
});

it("goes under the aircraft's layer, which must stay the map's topmost", () => {
  expect(ABOVE_WAY_ALOFT).toBe(EN_ROUTE_LAYER);
});

describe("pieces", () => {
  const line: [number, number, number][] = [
    [-83, 34.2, 8839],
    [-82, 34.6, 8839],
  ];

  it("cuts the line fine at the aircraft and longer on, never past 2 km (within the straight in degrees it is cut along), keeping its own points", () => {
    const cut = pieces(line, 0);
    expect(cut[0]).toEqual(line[0]);
    expect(cut.at(-1)).toEqual(line[1]);
    const lengths = cut.slice(1).map((p, k) => metres(cut[k], p));
    expect(lengths[0]).toBeCloseTo(50, 0);
    for (const l of lengths) expect(l).toBeLessThanOrEqual(2010);
    for (let k = 1; k < lengths.length - 1; k++) expect(lengths[k]).toBeGreaterThanOrEqual(lengths[k - 1] - 0.5);
    expect(lengths.slice(-3, -1).every((l) => Math.abs(l - 2000) < 10)).toBe(true);
    // Heights between its points along the straight between them.
    expect(cut.every((p) => p[2] === 8839)).toBe(true);
  });

  it("starts long when the way has already run far, and is nothing with nothing", () => {
    const [a, b] = pieces(line, 100_000);
    expect(Math.abs(metres(a, b) - 2000)).toBeLessThan(10);
    expect(pieces([], 0)).toEqual([]);
  });
});

describe("screenAlong", () => {
  // An eye 1000 m back along z, a focal length of 1 (90 degrees across) on a 1000 px square: x and y metres plainly scaled.
  const clip = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 1000];
  const at = (x: number, y: number, z: number, part: "left" | "approach" = "left") => ({ at: [x, y, z] as [number, number, number], part });

  it("is where each point stands on screen and the pixels along the line to it, carried on through the parts", () => {
    const { screen, along } = screenAlong(clip, [at(0, 0, 0), at(1000, 0, 0), at(1000, 1000, 0), at(1000, 1000, 0, "approach"), at(0, 1000, 0, "approach")], 1000, 1000);
    expect(screen[0]).toEqual([500, 500]);
    expect(screen[1]).toEqual([1000, 500]);
    expect(screen[2]).toEqual([1000, 0]);
    expect([...along]).toEqual([0, 500, 1000, 1000, 1500]);
  });

  it("adds nothing for a point behind the eye, which holds its neighbour's count", () => {
    const { screen, along } = screenAlong(clip, [at(0, 0, -2000), at(0, 0, 0), at(1000, 0, 0), at(1000, 0, -3000)], 1000, 1000);
    expect(screen[0]).toBeNull();
    expect(screen[3]).toBeNull();
    expect([...along]).toEqual([0, 0, 500, 500]);
  });
});
