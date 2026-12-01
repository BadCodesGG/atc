import { describe, expect, it } from "vitest";
import { airportsInView, inViewTitle } from "./airports-in-view";

const PORTS = [
  { code: "ATL", latitude: 33.6, longitude: -84.4 },
  { code: "CLT", latitude: 35.2, longitude: -80.9 },
  { code: "BTP", latitude: 40.8, longitude: -79.9 },
  { code: "HNL", latitude: 21.3, longitude: -157.9 },
];
const SOUTH = { west: -90, east: -75, south: 30, north: 42 };
const count = (total: number) => ({ total, ground: 0 });

describe("the airports in view of the World map", () => {
  it("are those in the view, the busiest first", () => {
    expect(airportsInView(PORTS, { ATL: count(90), CLT: count(120), HNL: count(300) }, SOUTH).map((r) => [r.airport.code, r.aircraft])).toEqual([
      ["CLT", 120],
      ["ATL", 90],
      ["BTP", null],
    ]);
  });
  it("puts one with no aircraft before one not counted, and equals by code", () => {
    expect(airportsInView(PORTS, { BTP: count(0), CLT: count(5), ATL: count(5) }, SOUTH).map((r) => r.airport.code)).toEqual(["ATL", "CLT", "BTP"]);
    expect(airportsInView(PORTS, { BTP: count(0) }, SOUTH).map((r) => r.airport.code)).toEqual(["BTP", "ATL", "CLT"]);
  });
  it("puts equals by code, however they were listed", () => {
    const equal = { ATL: count(5), BTP: count(5), CLT: count(5) };
    for (const list of [PORTS, [...PORTS].reverse()]) expect(airportsInView(list, equal, SOUTH).map((r) => r.airport.code)).toEqual(["ATL", "BTP", "CLT"]);
  });
  it("finds them across the antimeridian", () => {
    expect(airportsInView(PORTS, {}, { west: 170, east: 210, south: 10, north: 30 }).map((r) => r.airport.code)).toEqual(["HNL"]);
  });
  it("leaves the list it is given as it was", () => {
    const before = PORTS.map((p) => p.code);
    airportsInView(PORTS, { HNL: count(9) }, { west: -180, east: 180, south: -90, north: 90 });
    expect(PORTS.map((p) => p.code)).toEqual(before);
  });
  it("are told in the title row, one in the singular", () => {
    expect(inViewTitle(12, 340)).toEqual({ title: "12 airports", sub: "340 aircraft in view" });
    expect(inViewTitle(1, 1)).toEqual({ title: "1 airport", sub: "1 aircraft in view" });
    expect(inViewTitle(2, 12345, 20000)).toEqual({ title: "2 airports", sub: "12,345 of 20,000 aircraft in view" });
    expect(inViewTitle(2, 340, 340).sub).toBe("340 aircraft in view");
    expect(inViewTitle(0, 0)).toEqual({ title: "No airports", sub: "0 aircraft in view" });
  });
});
