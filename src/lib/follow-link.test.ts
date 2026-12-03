import { describe, expect, it } from "vitest";
import { asksToFollow, type FollowFetcher, lookupFollowed, readFollow, resumeNotice, strayFollow, withFollow } from "./follow-link";
import { MILE_M, shareableMap, stripPosition } from "./my-location";
import { mapHashOf, readShareView, shareLink } from "./share-link";
import { NO_FILTERS } from "./filters";

const BASE = "http://atc.test/";

describe("readFollow", () => {
  it("reads the followed flight and its En-route camera from the address", () => {
    expect(readFollow(`${BASE}?flight=JBU1897&follow=chase#map=9/33.7/-85.4`)).toEqual({ flight: "JBU1897", camera: "chase" });
    for (const camera of ["map", "chase", "cockpit", "side", "top"] as const) expect(readFollow(`${BASE}?flight=DAL1&follow=${camera}`)?.camera).toBe(camera);
  });

  it("upper-cases and trims the flight, as the page matches callsigns", () => {
    expect(readFollow(`${BASE}?flight=%20jbu1897%20&follow=top`)).toEqual({ flight: "JBU1897", camera: "top" });
  });

  it("follows in Map when the camera is not one the Journey card offers", () => {
    for (const camera of ["", "orbit", "drone", "CHASE", "chase2", "%3Cscript%3E"]) expect(readFollow(`${BASE}?flight=JBU1897&follow=${camera}`), camera).toEqual({ flight: "JBU1897", camera: "map" });
  });

  it("is no follow without both a flight and the follow parameter", () => {
    expect(readFollow(BASE)).toBeNull();
    expect(readFollow(`${BASE}?flight=JBU1897`)).toBeNull();
    expect(readFollow(`${BASE}?follow=chase`)).toBeNull();
    expect(readFollow(`${BASE}?flight=%20&follow=chase`)).toBeNull();
  });

  it("is no follow for a flight name no callsign, tail or hex could be", () => {
    for (const flight of ["A", "TOOLONGCALLSIGN", "DAL%2F1", "..%2F..", "D%20L"]) expect(readFollow(`${BASE}?flight=${flight}&follow=chase`), flight).toBeNull();
    expect(readFollow(`${BASE}?flight=G-ZBKJ&follow=side`)).toEqual({ flight: "G-ZBKJ", camera: "side" });
  });
});

describe("withFollow", () => {
  it("writes the followed flight and its camera, keeping every other part of the address", () => {
    const url = withFollow(`${BASE}?fixture=1&theme=dark#map=9/33.7/-85.4`, { flight: "JBU1897", camera: "cockpit" });
    expect(url.searchParams.get("flight")).toBe("JBU1897");
    expect(url.searchParams.get("follow")).toBe("cockpit");
    expect(url.searchParams.get("fixture")).toBe("1");
    expect(url.searchParams.get("theme")).toBe("dark");
    expect(url.hash).toBe("#map=9/33.7/-85.4");
  });

  it("round trips through readFollow", () => {
    const follow = { flight: "N3596W", camera: "side" as const };
    expect(readFollow(withFollow(BASE, follow).href)).toEqual(follow);
  });

  it("takes the follow and its flight out once the flight is no longer followed, and leaves an address with no follow as it was", () => {
    const url = withFollow(`${BASE}?flight=JBU1897&follow=chase&theme=dark#map=9/33.7/-85.4`, null);
    expect(url.search).toBe("?theme=dark");
    expect(url.hash).toBe("#map=9/33.7/-85.4");
    // A flight a search pick put in the address, with no follow, is not this one's to take out.
    expect(withFollow(`${BASE}?flight=DAL3104`, null).searchParams.get("flight")).toBe("DAL3104");
  });
});

describe("the share link while a flight is followed", () => {
  const filters = NO_FILTERS;
  const flat = { zoom: 9.5, lat: 33.70105, lng: -85.44859, bearing: -87, pitch: 39 };

  it("carries the flight, the camera and the Journey's flat shot, and reads back as a follow", () => {
    const url = shareLink(`${BASE}?fixture=1&fps=hold`, { airport: "atl", theme: "light", flight: "JBU1897", camera: "orbit", filters, map: mapHashOf(flat), follow: "chase" });
    expect(url.searchParams.get("flight")).toBe("JBU1897");
    expect(url.searchParams.get("follow")).toBe("chase");
    expect(url.searchParams.get("fixture")).toBe("1");
    expect(url.hash).toBe("#map=9.5/33.70105/-85.44859/-87/39");
    expect(readFollow(url.href)).toEqual({ flight: "JBU1897", camera: "chase" });
    expect(readShareView(url.href)).toMatchObject({ flight: "JBU1897", follow: "chase", map: mapHashOf(flat) });
  });

  it("carries no follow without a flight, and reads none from a link without one", () => {
    const url = shareLink(`${BASE}?flight=OLD1&follow=top`, { airport: "atl", theme: "light", flight: null, camera: "orbit", filters, map: null, follow: "chase" });
    expect(url.searchParams.has("follow")).toBe(false);
    expect(url.searchParams.has("flight")).toBe(false);
    expect(readShareView(url.href).follow).toBeNull();
  });

  it("reads an invalid camera in a link as Map, still followed", () => {
    expect(readShareView(`${BASE}?flight=JBU1897&follow=sideways`).follow).toBe("map");
  });

  it("never gives the reader's position away: a flat shot within 50 mi of a position read is dropped, and the flight and camera still resume", () => {
    // The reader is 20 mi from where the followed flight is now.
    const here = { latitude: flat.lat + (20 * MILE_M) / 111_195, longitude: flat.lng };
    const map = shareableMap(mapHashOf(flat), here);
    expect(map).toBeNull();
    const link = stripPosition(shareLink(BASE, { airport: "atl", theme: "light", flight: "JBU1897", camera: "orbit", filters, map, follow: "cockpit" }).href, here);
    const url = new URL(link);
    expect(url.hash).toBe("");
    expect(url.searchParams.get("flight")).toBe("JBU1897");
    expect(url.searchParams.get("follow")).toBe("cockpit");
    expect(readFollow(link)).toEqual({ flight: "JBU1897", camera: "cockpit" });
    // Further than 50 mi off, the flat shot is kept.
    const far = { latitude: flat.lat + (60 * MILE_M) / 111_195, longitude: flat.lng };
    expect(shareableMap(mapHashOf(flat), far)).toEqual(mapHashOf(flat));
  });
});

describe("lookupFollowed", () => {
  const answer = { hex: "a37fb0", callsign: "JBU1897", registration: null, typeCode: "A320", latitude: 33.7, longitude: -85.4, altitudeFt: 11000, groundSpeedKt: 420, route: null };
  const fetcher = (table: Record<string, { status: number; body?: unknown } | Error>): FollowFetcher & { asked: string[] } => {
    const asked: string[] = [];
    const f = async (url: string) => {
      asked.push(url);
      const r = table[url] ?? { status: 404 };
      if (r instanceof Error) throw r;
      return { status: r.status, body: r.body ?? null };
    };
    return Object.assign(f, { asked });
  };

  it("finds a flight still on the feed by its callsign", async () => {
    const f = fetcher({ "/api/flight/JBU1897": { status: 200, body: answer } });
    expect(await lookupFollowed("JBU1897", f)).toEqual({ kind: "found", flight: answer });
  });

  it("says a flight the feed no longer has is gone", async () => {
    expect(await lookupFollowed("JBU1897", fetcher({}))).toEqual({ kind: "gone" });
  });

  it("says nothing either way when the feed cannot be asked (an outage, a busy server, a bad answer)", async () => {
    expect(await lookupFollowed("JBU1897", fetcher({ "/api/flight/JBU1897": { status: 503 } }))).toEqual({ kind: "unknown" });
    expect(await lookupFollowed("JBU1897", fetcher({ "/api/flight/JBU1897": { status: 502 } }))).toEqual({ kind: "unknown" });
    expect(await lookupFollowed("JBU1897", fetcher({ "/api/flight/JBU1897": new Error("offline") }))).toEqual({ kind: "unknown" });
    expect(await lookupFollowed("JBU1897", fetcher({ "/api/flight/JBU1897": { status: 200, body: { callsign: "JBU1897" } } }))).toEqual({ kind: "unknown" });
  });

  it("finds a flight with no callsign by its hex, which the address names it by, airborne", async () => {
    const aircraft = { id: "a37fb0", callsign: null, typeCode: "A320", military: false, latitude: 33.7, longitude: -85.4, altitudeFt: 11000, onGround: false, groundSpeedKt: 420, trackDeg: 270, verticalRateFpm: 0 };
    const f = fetcher({ "/api/hex/a37fb0": { status: 200, body: { hex: "a37fb0", time: 1, aircraft } } });
    expect(await lookupFollowed("A37FB0", f)).toEqual({ kind: "found", flight: { hex: "a37fb0", callsign: null, registration: null, typeCode: "A320", latitude: 33.7, longitude: -85.4, altitudeFt: 11000, groundSpeedKt: 420, route: null } });
    expect(f.asked).toEqual(["/api/flight/A37FB0", "/api/hex/a37fb0"]);
  });

  it("says a hex the feed has no position for, or has on the ground, is gone", async () => {
    expect(await lookupFollowed("A37FB0", fetcher({ "/api/hex/a37fb0": { status: 200, body: { hex: "a37fb0", time: 1, aircraft: null } } }))).toEqual({ kind: "gone" });
    const parked = { id: "a37fb0", callsign: null, typeCode: null, military: false, latitude: 33.6, longitude: -84.4, altitudeFt: 0, onGround: true, groundSpeedKt: 0, trackDeg: null, verticalRateFpm: null };
    expect(await lookupFollowed("A37FB0", fetcher({ "/api/hex/a37fb0": { status: 200, body: { hex: "a37fb0", time: 1, aircraft: parked } } }))).toEqual({ kind: "gone" });
  });
});

describe("resumeNotice", () => {
  it("says the followed flight is no longer on the feed", () => {
    expect(resumeNotice("JBU1897", "gone")).toBe("JBU1897 is no longer on the feed, so it is not being followed.");
  });

  it("says the feed could not be asked, rather than that the flight is gone", () => {
    expect(resumeNotice("JBU1897", "unknown")).toBe("JBU1897 could not be found on the feed just now, so it is not being followed.");
  });

  it("says a flight the feed has but the map never drew could not be shown, not that it left the feed", () => {
    expect(resumeNotice("JBU1897", "unshown")).toBe("JBU1897 could not be shown, so it is not being followed.");
  });
});

describe("asksToFollow", () => {
  it("tells a Resume's flight from a selection's", () => {
    expect(asksToFollow(new URLSearchParams("flight=JBU1897&follow=chase"))).toBe(true);
    expect(asksToFollow(new URLSearchParams("flight=JBU1897"))).toBe(false);
  });
});

describe("strayFollow: a follow= that names no flight to follow is taken out of the address", () => {
  const BASE = "https://atc.badcodes.dev/";
  it("takes out a follow with no flight, keeping the rest", () => {
    expect(strayFollow(`${BASE}?follow=chase&airport=clt#map=7/33.6/-84.4`)?.href).toBe(`${BASE}?airport=clt#map=7/33.6/-84.4`);
  });

  it("takes out a follow and an empty or unusable flight with it", () => {
    expect(strayFollow(`${BASE}?flight=&follow=side`)?.href).toBe(BASE);
    expect(strayFollow(`${BASE}?flight=%24%24&follow=chase&fixture=1`)?.href).toBe(`${BASE}?fixture=1`);
  });

  it("leaves an address alone that asks to follow a flight it can name, or has no follow", () => {
    expect(strayFollow(`${BASE}?flight=JBU1897&follow=bogus`)).toBeNull();
    expect(strayFollow(`${BASE}?flight=AB&follow=chase`)).toBeNull();
    expect(strayFollow(`${BASE}?flight=DAL1947`)).toBeNull();
    expect(strayFollow(BASE)).toBeNull();
  });
});
