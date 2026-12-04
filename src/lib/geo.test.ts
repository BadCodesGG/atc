import { describe, expect, it } from "vitest";
import { arcRad, bearingRad, EARTH_RADIUS_M, onLeg, toGeo, toLocal } from "./geo";

const ATL = { latitude: 33.6367, longitude: -84.4281 };

describe("geo", () => {
  it("puts one minute of latitude about a nautical mile north", () => {
    const [x, y] = toLocal(ATL, ATL.latitude + 1 / 60, ATL.longitude);
    expect(Math.abs(x)).toBeLessThan(0.01);
    expect(y).toBeCloseTo(1853, -1);
  });

  it("round-trips points across the field", () => {
    for (const [lat, lon] of [[33.65, -84.45], [33.62, -84.40], [33.8, -84.1]]) {
      const [x, y] = toLocal(ATL, lat, lon);
      const [la, lo] = toGeo(ATL, x, y);
      expect(la).toBeCloseTo(lat, 9);
      expect(lo).toBeCloseTo(lon, 9);
    }
  });
});

describe("great circles", () => {
  const EQ = { latitude: 0, longitude: 0 };
  const quarter = (Math.PI / 2) * EARTH_RADIUS_M;

  it("bearingRad: north is 0 and east a quarter turn, in radians", () => {
    expect(bearingRad(EQ, { latitude: 1, longitude: 0 })).toBeCloseTo(0, 12);
    expect(bearingRad(EQ, { latitude: 0, longitude: 1 })).toBeCloseTo(Math.PI / 2, 12);
    expect(bearingRad(EQ, { latitude: 0, longitude: -1 })).toBeCloseTo(-Math.PI / 2, 12);
  });

  it("arcRad: a quarter of the equator is a quarter turn of arc; one minute of latitude about a nautical mile", () => {
    expect(arcRad(EQ, { latitude: 0, longitude: 90 })).toBeCloseTo(Math.PI / 2, 12);
    expect(arcRad(ATL, { latitude: ATL.latitude + 1 / 60, longitude: ATL.longitude }) * EARTH_RADIUS_M).toBeCloseTo(1853, -1);
  });

  it("onLeg: off, along and the length, metres, negative short of the start", () => {
    const leg = onLeg(EQ, { latitude: 0, longitude: 90 }, { latitude: 1, longitude: 45 });
    expect(leg.lengthM).toBeCloseTo(quarter, 3);
    expect(leg.offM).toBeCloseTo((Math.PI / 180) * EARTH_RADIUS_M, 3);
    expect(leg.alongM).toBeCloseTo(quarter / 2, 0);
    expect(onLeg(EQ, { latitude: 0, longitude: 90 }, { latitude: 0, longitude: -10 }).alongM).toBeCloseTo(-(quarter / 9), 3);
  });
});
