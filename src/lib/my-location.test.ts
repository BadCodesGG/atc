import { describe, expect, it } from "vitest";
import { AIRPORTS } from "./airports";
import { NO_FILTERS } from "./filters";
import {
  accuracyMiles,
  bearingDeg,
  circleBounds,
  compassPoint,
  DEFAULT_RADIUS_MI,
  distanceM,
  fixAge,
  formatMiles,
  groupOf,
  hintsAtArea,
  holdsPosition,
  isRoughFix,
  MILE_M,
  nearestAirport,
  nearestKnown,
  overhead,
  RADII_MI,
  shareableMap,
  shareNoteFor,
  stripPosition,
  widerRadius,
  widerThanCircle,
  writableView,
} from "./my-location";
import { cellsCovering } from "./region";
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
  const at = (id: string, dLat: number, dLon: number, onGround = false) => ({ id, onGround, latitude: HERE.latitude + dLat, longitude: HERE.longitude + dLon });
  const items = [at("far", 0.5, 0), at("near", 0.02, 0), at("mid", 0, -0.1), at("bad", Number.NaN, 0), at("east", 0, 0.05), at("parked", 0.01, 0, true)];

  it("keeps the airborne within the radius, nearest first, with their compass point", () => {
    const list = overhead(HERE, items, 10);
    expect(list.map((o) => o.item.id)).toEqual(["near", "east", "mid"]);
    expect(list.map((o) => o.point)).toEqual(["N", "E", "W"]);
  });
  it("widens with the radius", () => {
    expect(overhead(HERE, items, 50).map((o) => o.item.id)).toEqual(["near", "east", "mid", "far"]);
    expect(overhead(HERE, items, 5).map((o) => o.item.id)).toEqual(["near", "east"]);
  });
  it("never counts an aircraft on the ground", () => {
    expect(overhead(HERE, [at("parked", 0, 0, true)], 50)).toEqual([]);
  });
  it("is empty with nothing near, and names the nearest known airborne aircraft", () => {
    const far = [at("far", 2, 0), at("farther", 3, 0), at("parked", 0, 0, true)];
    expect(overhead(HERE, far, 10)).toEqual([]);
    expect(nearestKnown(HERE, far)?.item.id).toBe("far");
    expect(nearestKnown(HERE, [])).toBeNull();
  });
  it("offers 5, 10, 25 and 50 miles, 10 by default, each widening to the next", () => {
    expect(RADII_MI).toEqual([5, 10, 25, 50]);
    expect(DEFAULT_RADIUS_MI).toBe(10);
    expect([widerRadius(5), widerRadius(10), widerRadius(25), widerRadius(50)]).toEqual([10, 25, 50, null]);
  });
});

describe("miles and fixes", () => {
  it("shows distance in statute miles", () => {
    expect(formatMiles(MILE_M * 2.34)).toBe("2.3 mi");
    expect(formatMiles(MILE_M * 17.4)).toBe("17 mi");
  });
  it("a fix is rough over a kilometre, and may be wrong when its error is wider than the circle", () => {
    expect(isRoughFix(1000)).toBe(false);
    expect(isRoughFix(1001)).toBe(true);
    expect(accuracyMiles(4800)).toBe(3);
    expect(accuracyMiles(300)).toBe(1);
    expect(widerThanCircle(5 * MILE_M, 10)).toBe(false);
    expect(widerThanCircle(11 * MILE_M, 10)).toBe(true);
  });
  it("says how old a lost fix is", () => {
    expect(fixAge(20_000)).toBe("under a minute ago");
    expect(fixAge(60_000)).toBe("1 min ago");
    expect(fixAge(150_000)).toBe("2 min ago");
  });
});

describe("groupOf", () => {
  const a = (typeCode: string | null, category: string | null = null, military = false, callsign: string | null = null) => ({ typeCode, category, military, callsign });
  it("reads military by its flag, whatever the type", () => {
    expect(groupOf(a("B738", "A3", true))).toBe("Military");
  });
  it("reads helicopters by type or category", () => {
    expect(groupOf(a("B407"))).toBe("Helicopter");
    expect(groupOf(a(null, "A7"))).toBe("Helicopter");
  });
  it("reads light aircraft and business jets as Private", () => {
    expect(groupOf(a("C172"))).toBe("Private");
    expect(groupOf(a(null, "A1"))).toBe("Private");
    expect(groupOf(a("C56X", null, false, "N123AB"))).toBe("Private");
  });
  it("reads airliners, a regional jet under an airline's callsign among them", () => {
    expect(groupOf(a("A320"))).toBe("Airliner");
    expect(groupOf(a("CRJ9", null, false, "EDV5123"))).toBe("Airliner");
  });
  it("reads an unknown type with no category as Aircraft, never a guess", () => {
    expect(groupOf(a(null))).toBe("Aircraft");
    expect(groupOf(a("ZZZZ"))).toBe("Aircraft");
    expect(groupOf(a(null, "B6"))).toBe("Aircraft");
  });
});

describe("the feed's cells for the circle", () => {
  it("covers the whole circle, past the cell the position is in", () => {
    const b = circleBounds({ latitude: 33.9, longitude: -84.4 }, 50);
    expect(b.north - 33.9).toBeCloseTo((50 * MILE_M) / 111_195, 2);
    const cells = cellsCovering(b);
    expect(cells.length).toBeGreaterThan(1);
    expect(cells.every((c) => Math.abs(c.latitude - 33.9) <= 4 && Math.abs(c.longitude + 84.4) <= 4)).toBe(true);
  });
});

describe("nearestAirport and the area a nearby flight hints at", () => {
  it("finds ATL just north of it, and nothing far from any airport", () => {
    const atl = nearestAirport({ latitude: 33.74, longitude: -84.43 }, AIRPORTS, 10);
    expect(atl?.item.code).toBe("atl");
    expect(atl?.point).toBe("S");
    expect(nearestAirport({ latitude: 0, longitude: -150 }, AIRPORTS, 50)).toBeNull();
  });
  it("a flight within 10 miles hints at the area at any height", () => {
    expect(hintsAtArea({ distanceM: 3 * MILE_M, item: { altitudeFt: 3500 } })).toBe(true);
    expect(hintsAtArea({ distanceM: 5 * MILE_M, item: { altitudeFt: 35_000 } })).toBe(true);
    expect(hintsAtArea({ distanceM: 11 * MILE_M, item: { altitudeFt: 35_000 } })).toBe(false);
    expect(hintsAtArea({ distanceM: 30 * MILE_M, item: { altitudeFt: 3500 } })).toBe(false);
  });
});

describe("writableView", () => {
  it("never lets the address carry a view over the reader's area, before or after the freeze lifts", () => {
    expect(writableView(HERE, HERE)).toBe(false);
    expect(writableView({ latitude: 34.2, longitude: -84.4 }, HERE)).toBe(false);
    expect(writableView({ latitude: 40.64, longitude: -73.78 }, HERE)).toBe(true);
    expect(writableView(HERE, null)).toBe(true);
  });
});

describe("privacy: the written address and share link never hold the coordinates", () => {
  /** The position's digits, as a link could carry them, checked as plain text (not through holdsPosition). */
  const leaks = (text: string) => ["33.6407", "-84.4277", "33.64", "-84.42", "33.641", "-84.428"].filter((s) => decodeURIComponent(text).includes(s));

  it("holdsPosition finds the position as written to any precision, and not a place a few miles off", () => {
    expect(holdsPosition("https://x/#map=9/33.6407/-84.4277", HERE)).toBe(true);
    expect(holdsPosition("https://x/?c=33.64%2C-84.43", HERE)).toBe(true);
    expect(holdsPosition("https://x/#map=9/33.75/-84.39", HERE)).toBe(false);
    expect(holdsPosition("https://x/#map=9/33.6407/-80.1", HERE)).toBe(false);
  });
  it("strips position keys from the query and the hash, keeping the rest", () => {
    const out = stripPosition("https://atc.example/?airport=KATL&lat=33.6407&lon=-84.4277#flight=abc&me=33.6407,-84.4277", HERE);
    expect(leaks(out)).toEqual([]);
    expect(out).toBe("https://atc.example/?airport=KATL#flight=abc");
  });
  it("drops the query and hash when the coordinates hide under another name, the map's view among them", () => {
    expect(stripPosition("https://atc.example/share?c=33.641,-84.428", HERE)).toBe("https://atc.example/share");
    const out = stripPosition("https://atc.example/?flight=DAL1#map=9/33.6407/-84.4277", HERE);
    expect(leaks(out)).toEqual([]);
  });
  it("leaves an address without the position as it was", () => {
    const url = "https://atc.example/?airport=KATL#map=6/30/-90";
    expect(stripPosition(url, HERE)).toBe(url);
  });

  const view = (extra: Partial<ShareView>): ShareView => ({ airport: "jfk", theme: "light", flight: null, camera: "orbit", filters: NO_FILTERS, map: null, follow: null, ...extra });
  const near: MapHash = { zoom: 9, lat: HERE.latitude, lng: HERE.longitude, bearing: 0, pitch: 0 };
  it("a share link made while following a flight over the position holds the flight and its camera, never the position", () => {
    const link = stripPosition(shareLink("https://atc.example/?fixture=1", view({ flight: "JBU1897", follow: "chase", map: shareableMap(near, HERE) })).href, HERE);
    expect(leaks(link)).toEqual([]);
    const url = new URL(link);
    expect(url.hash).toBe("");
    expect(url.searchParams.get("flight")).toBe("JBU1897");
    expect(url.searchParams.get("follow")).toBe("chase");
  });
  it("a share link made with the map over the position never holds it", () => {
    const link = stripPosition(shareLink("https://atc.example/?lat=33.6407&lon=-84.4277", view({ map: near })).href, HERE);
    expect(leaks(link)).toEqual([]);
  });
  it("a share link of a flight with no map position keeps the flight", () => {
    const link = stripPosition(shareLink("https://atc.example/#map=9/33.6407/-84.4277", view({ flight: "DAL1947" })).href, HERE);
    expect(leaks(link)).toEqual([]);
    expect(link).toContain("flight=DAL1947");
  });
  it("a share link of the earlier place keeps that place", () => {
    const earlier: MapHash = { zoom: 7, lat: 40.64, lng: -73.78, bearing: 0, pitch: 0 };
    const link = stripPosition(shareLink("https://atc.example/", view({ map: earlier })).href, HERE);
    expect(link).toContain("40.64");
    expect(leaks(link)).toEqual([]);
  });

  // About 39 miles north of the position: too far for holdsPosition (a kilometre), near enough to give the area away.
  const nearby: MapHash = { zoom: 9, lat: 34.2, lng: -84.4, bearing: 0, pitch: 0 };
  it("shareableMap drops a view within Overhead's widest circle of the last position, as the address writer does", () => {
    expect(shareableMap(nearby, HERE)).toBeNull();
    expect(shareableMap(near, HERE)).toBeNull();
    const earlier: MapHash = { zoom: 7, lat: 40.64, lng: -73.78, bearing: 0, pitch: 0 };
    expect(shareableMap(earlier, HERE)).toBe(earlier);
    expect(shareableMap(nearby, null)).toBe(nearby);
    expect(shareableMap(null, HERE)).toBeNull();
  });
  it("a share link made after a fix carries no map view near the reader, though stripPosition alone would keep it", () => {
    const unguarded = stripPosition(shareLink("https://atc.example/", view({ map: nearby })).href, HERE);
    expect(unguarded).toContain("#map=");
    const link = stripPosition(shareLink("https://atc.example/", view({ flight: "DAL1947", map: shareableMap(nearby, HERE) })).href, HERE);
    expect(link).not.toContain("#map=");
    expect(link).not.toContain("34.2");
    expect(link).toContain("flight=DAL1947");
  });
});

describe("shareNoteFor: what the share panel says once a position has been read", () => {
  const flight = (miles: number, altitudeFt: number | null, onGround = false) => ({ latitude: HERE.latitude + miles / 69.1, longitude: HERE.longitude, altitudeFt, onGround });
  it("says nothing before a position has been read", () => {
    expect(shareNoteFor(null, flight(3, 3500))).toBeNull();
  });
  it("says the link leaves the position out, with or without a flight in it", () => {
    expect(shareNoteFor(HERE, null)).toBe("Your location is not in the link.");
    expect(shareNoteFor(HERE, flight(11, 35_000))).toBe("Your location is not in the link.");
    expect(shareNoteFor(HERE, flight(30, 3500))).toBe("Your location is not in the link.");
    expect(shareNoteFor(HERE, flight(3, 0, true))).toBe("Your location is not in the link.");
  });
  it("warns when the flight in the link is within 10 miles of the reader where it is now, at any height", () => {
    expect(shareNoteFor(HERE, flight(3, 3500))).toBe("Your location is not in the link, but a flight near you hints at your area.");
    expect(shareNoteFor(HERE, flight(5, 35_000))).toBe("Your location is not in the link, but a flight near you hints at your area.");
  });
});
