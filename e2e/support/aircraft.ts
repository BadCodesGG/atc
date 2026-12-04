import type { Aircraft } from "../../src/lib/traffic";

/**
 * A whole Aircraft as /api/traffic answers it (src/lib/traffic.ts), for a spec that stubs a live airport's feed: by
 * default TST123, an A320 taxiing east at 12 kt on Atlanta's field. `x` and `y` are metres east and north of the
 * airport's reference point, which the tracker places it by; without them it is never drawn or listed, so an
 * override that moves it must move them too.
 */
export function makeAircraft(overrides: Partial<Aircraft> = {}): Aircraft {
  return {
    id: "a1b2c3",
    callsign: "TST123",
    registration: null,
    typeCode: "A320",
    military: false,
    category: "A3",
    latitude: 33.6405,
    longitude: -84.4277,
    x: 37,
    y: 423,
    altitudeFt: 0,
    onGround: true,
    groundSpeedKt: 12,
    trackDeg: 90,
    verticalRateFpm: 0,
    positionAge: 0,
    source: "adsb_icao",
    squawk: null,
    ...overrides,
  };
}

/** Any /api/* request: a context-wide 503 stub matches the bare canonical path, as the page's own routes do. */
export const anyApi = (url: URL): boolean => url.pathname.startsWith("/api/");
