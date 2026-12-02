import { describe, expect, it } from "vitest";
import {
  bearingDeg,
  compassPoint,
  DEFAULT_RADIUS_MI,
  distanceM,
  formatDistance,
  formatRadius,
  holdsPosition,
  isRoughFix,
  MILE_M,
  overhead,
  mapHashToWrite,
  privateView,
  RADII_MI,
  shareableMap,
  stripPosition,
} from "./my-location";
import { NO_FILTERS } from "./filters";
import { type MapHash, shareLink, type ShareView } from "./share-link";

/** A fixture position near ATL. */
const HERE = { latitude: 33.6407, longitude: -84.4277 };

describe("distance and bearing", () => {
  it("one degree of latitude is about 69 miles, due north", () => {
    const north = { latitude: HERE.latitude + 1, longitude: HERE.longitude };
    expect(distanceM(HERE, north) / MILE_M).toBeCloseTo(69.1, 0);
    expect(bearingDeg(HERE, north)).toBeCloseTo(0, 5);
  });
  it("a point due east bears 90 and one due south 180", () => {
    expect(bearingDeg(HERE, { latitude: HERE.latitude, longitude: HERE.longitude + 0.1 })).toBeCloseTo(90, 0);
    expect(bearingDeg(HERE, { latitude: HERE.latitude - 0.1, longitude: HERE.longitude })).toBeCloseTo(180, 5);
  });
  it("is zero to itself", () => {
    expect(distanceM(HERE, HERE)).toBe(0);
  });
});

describe("compassPoint", () => {
  it.each([
    [0, "N"],
    [22, "N"],
    [23, "NE"],
    [90, "E"],
    [135, "SE"],
    [180, "S"],
    [225, "SW"],
    [270, "W"],
    [315, "NW"],
    [338, "N"],
    [360, "N"],
    [-45, "NW"],
  ] as const)("%d reads %s", (b, p) => {
    expect(compassPoint(b)).toBe(p);
  });
});

describe("overhead", () => {
  const at = (id: string, dLat: number, dLon: number) => ({ id, latitude: HERE.latitude + dLat, longitude: HERE.longitude + dLon });
  const items = [at("far", 0.5, 0), at("near", 0.02, 0), at("mid", 0, -0.1), at("bad", Number.NaN, 0), at("east", 0, 0.05)];

  it("keeps those within the radius, nearest first, with their compass point", () => {
    const list = overhead(HERE, items, 10);
    expect(list.map((o) => o.item.id)).toEqual(["near", "east", "mid"]);
    expect(list.map((o) => o.point)).toEqual(["N", "E", "W"]);
  });
  it("widens with the radius", () => {
    expect(overhead(HERE, items, 50).map((o) => o.item.id)).toEqual(["near", "east", "mid", "far"]);
    expect(overhead(HERE, items, 5).map((o) => o.item.id)).toEqual(["near", "east"]);
  });
  it("is empty with nothing near", () => {
    expect(overhead(HERE, [at("far", 2, 0)], 10)).toEqual([]);
  });
  it("offers 5, 10, 25 and 50 miles, 10 by default", () => {
    expect(RADII_MI).toEqual([5, 10, 25, 50]);
    expect(DEFAULT_RADIUS_MI).toBe(10);
  });
});

describe("units and fixes", () => {
  it("shows distance and radius in the app's unit", () => {
    expect(formatDistance(MILE_M * 2.34, "mi")).toBe("2.3 mi");
    expect(formatDistance(12_400, "km")).toBe("12 km");
    expect(formatRadius(10, "mi")).toBe("10 mi");
    expect(formatRadius(10, "km")).toBe("16 km");
  });
  it("a fix is rough over a kilometre", () => {
    expect(isRoughFix(1000)).toBe(false);
    expect(isRoughFix(1001)).toBe(true);
  });
});

describe("privacy: the written address and share link never hold the coordinates", () => {
  it("strips position keys from the query and the hash", () => {
    const out = stripPosition("https://atc.example/?airport=KATL&lat=33.6407&lon=-84.4277#map=10/33.6407/-84.4277&me=1", HERE);
    expect(holdsPosition(out, HERE)).toBe(false);
    expect(out).not.toMatch(/lat=|lon=|me=/);
  });
  it("leaves an address without the position as it was", () => {
    const url = "https://atc.example/?airport=KATL#flight=abc123";
    expect(stripPosition(url, HERE)).toBe(url);
  });
  it("drops query and hash when the coordinates hide under another name", () => {
    const out = stripPosition("https://atc.example/share?c=33.641,-84.428", HERE);
    expect(holdsPosition(out, HERE)).toBe(false);
    expect(out).toBe("https://atc.example/share");
  });
});

describe("privateView", () => {
  it("a view near the position is private, one far from it is not, and none is without a position", () => {
    expect(privateView({ latitude: 33.7, longitude: -84.4 }, HERE)).toBe(true);
    expect(privateView({ latitude: 40.64, longitude: -73.78 }, HERE)).toBe(false);
    expect(privateView({ latitude: 33.7, longitude: -84.4 }, null)).toBe(false);
  });
});

describe("privacy: the address the map writes and the share link the page makes", () => {
  const near = { zoom: 9, lat: HERE.latitude, lng: HERE.longitude, bearing: 0, pitch: 0 };
  const far = { zoom: 7, lat: 40.64, lng: -73.78, bearing: 0, pitch: 0 };
  const view = (map: MapHash | null): ShareView => ({ airport: "jfk", theme: "light", flight: null, camera: "orbit", filters: NO_FILTERS, map });

  it("the map writes no camera near the position into the address", () => {
    const hash = mapHashToWrite("#map=6/30/-90", near, HERE);
    expect(hash).toBe("#map=6/30/-90");
    expect(holdsPosition(`https://atc.example/${hash}`, HERE)).toBe(false);
  });
  it("the map writes a camera away from the position, and any camera with no position held", () => {
    expect(mapHashToWrite("", far, HERE)).toContain("40.64");
    expect(mapHashToWrite("", near, null)).toContain("33.6407");
  });
  it("a share link made at the position never holds it", () => {
    const link = stripPosition(shareLink("https://atc.example/?lat=33.6407&lon=-84.4277", view(shareableMap(near, HERE))).href, HERE);
    expect(holdsPosition(link, HERE)).toBe(false);
    expect(link.toLowerCase()).toContain("jfk");
  });
  it("a share link away from the position keeps its map view", () => {
    const link = stripPosition(shareLink("https://atc.example/", view(shareableMap(far, HERE))).href, HERE);
    expect(link).toContain("40.64");
  });
});
