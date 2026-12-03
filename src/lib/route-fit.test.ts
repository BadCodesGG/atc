import { describe, expect, it } from "vitest";
import { AIRPORTS } from "./airports";
import { fittingRoute, mapFollowOrigin, routeFits } from "./route-fit";
import type { FlightRoute, RouteEnd } from "./routes";

const end = (code: string, city: string, latitude?: number, longitude?: number): RouteEnd => ({ code, city, country: "US", ...(latitude !== undefined && longitude !== undefined ? { latitude, longitude } : {}) });
const MEM = end("MEM", "Memphis", 35.0424, -89.9767);
const LAX = end("LAX", "Los Angeles", 33.9425, -118.408);
const JAX = end("JAX", "Jacksonville", 30.4941, -81.6879);
const MSP = end("MSP", "Minneapolis", 44.882, -93.2218);
const ATL = end("ATL", "Atlanta", 33.6367, -84.4281);
const MEX = end("MEX", "Mexico City", 19.4363, -99.0721);
const DFW = end("DFW", "Dallas-Fort Worth", 32.8968, -97.038);
const AUS = end("AUS", "Austin", 30.1945, -97.6699);
const route = (origin: RouteEnd, destination: RouteEnd): FlightRoute => ({ origin, destination });

/** An aircraft as the map and the journey read one. */
const at = (latitude: number, longitude: number, altitudeFt: number, verticalRateFpm: number | null, headingDeg: number, onGround = false) => ({ latitude, longitude, altitudeFt, onGround, verticalRateFpm, headingDeg });

describe("routeFits: a flight's route agrees with what the aircraft is doing (plan item 12)", () => {
  it("DAL1350 descending into Atlanta is not on its next leg, Memphis to Los Angeles", () => {
    // 40 km west of Atlanta at 9,000 ft, descending, heading east for the field.
    expect(routeFits(route(MEM, LAX), at(33.68, -84.86, 9_000, -1_500, 95), AIRPORTS)).toBe(false);
  });

  it("DAL1206 descending at 3,800 ft near Atlanta is not on Jacksonville to Minneapolis, though that line passes over Atlanta", () => {
    // 24% along JAX to MSP is within tens of km of ATL: only what the aircraft is doing tells the leg is wrong.
    expect(routeFits(route(JAX, MSP), at(33.75, -84.6, 3_800, -900, 120), AIRPORTS)).toBe(false);
  });

  it("an arrival into its own destination fits", () => {
    expect(routeFits(route(MEM, ATL), at(33.68, -84.86, 9_000, -1_500, 95), AIRPORTS)).toBe(true);
  });

  it("a departure climbing out of its own origin fits", () => {
    expect(routeFits(route(DFW, AUS), at(32.7, -97.06, 4_000, 1_800, 180), AIRPORTS)).toBe(true);
  });

  it("an aircraft arriving where its route sets out is on the next leg: it does not fit", () => {
    expect(routeFits(route(ATL, MEM), at(33.68, -84.86, 9_000, -1_500, 95), AIRPORTS)).toBe(false);
  });

  it("an aircraft climbing out of its route's destination is on the leg before: it does not fit", () => {
    expect(routeFits(route(MEM, ATL), at(33.6, -84.2, 5_000, 2_000, 90), AIRPORTS)).toBe(false);
  });

  it("an arrival level in the circuit, heading away from the field (downwind), keeps its route into it", () => {
    // 8 km north-east of Atlanta at 4,000 ft (about 3,000 ft above the field), level, heading east: the map colours
    // it departing by its heading alone, which is a guess, not a reason to call its route a wrong leg.
    expect(routeFits(route(LAX, ATL), at(33.68, -84.36, 4_000, 0, 90), AIRPORTS)).toBe(true);
    expect(routeFits(route(LAX, ATL), at(33.68, -84.36, 4_000, null, 90), AIRPORTS)).toBe(true);
  });

  it("a cruise far off the leg's great circle does not fit; one on it does", () => {
    // Over Ohio at FL350: nowhere near Memphis to Los Angeles.
    expect(routeFits(route(MEM, LAX), at(40.0, -83.0, 35_000, 0, 270), AIRPORTS)).toBe(false);
    // Over Oklahoma, between them.
    expect(routeFits(route(MEM, LAX), at(35.3, -97.5, 35_000, 0, 265), AIRPORTS)).toBe(true);
  });

  it("an aircraft on the ground, or a route with ends it cannot place, is not judged", () => {
    expect(routeFits(route(MEM, LAX), at(33.64, -84.43, 0, 0, 90, true), AIRPORTS)).toBe(true);
    expect(routeFits(route(end("ZZZ", "Nowhere"), end("YYY", "Elsewhere")), at(40.0, -83.0, 35_000, 0, 270), AIRPORTS)).toBe(true);
  });

  it("fittingRoute gives the route when it fits and null when it does not, or with no aircraft to judge by", () => {
    const r = route(MEM, LAX);
    expect(fittingRoute(r, at(35.3, -97.5, 35_000, 0, 265), AIRPORTS)).toBe(r);
    expect(fittingRoute(r, at(33.68, -84.86, 9_000, -1_500, 95), AIRPORTS)).toBeNull();
    expect(fittingRoute(null, at(35.3, -97.5, 35_000, 0, 265), AIRPORTS)).toBeNull();
    expect(fittingRoute(r, null, AIRPORTS)).toBe(r);
  });
});

describe("mapFollowOrigin: where a flight followed from the map set out", () => {
  const atl = AIRPORTS.find((a) => a.code === "atl")!;
  const dfw = AIRPORTS.find((a) => a.code === "dfw")!;

  it("a built origin is the route's, and the page lands on it while the flight is near", () => {
    expect(mapFollowOrigin(route(DFW, AUS), at(32.7, -97.06, 4_000, 1_800, 180), AIRPORTS)).toEqual({ origin: dfw, originKnown: true, landHere: true });
  });

  it("an unbuilt origin (MEX) on a flight arriving at Atlanta never takes Atlanta, its destination, as its origin", () => {
    const got = mapFollowOrigin(route(MEX, ATL), at(33.68, -84.86, 9_000, -1_500, 95), AIRPORTS);
    expect(got.originKnown).toBe(false);
    expect(got.origin.code).not.toBe("atl");
    expect(got.landHere).toBe(false);
  });

  it("no route, climbing out of a built airport: it set out there, a stand-in the page may land on", () => {
    expect(mapFollowOrigin(null, at(32.7, -97.06, 4_000, 1_800, 180), AIRPORTS)).toEqual({ origin: dfw, originKnown: false, landHere: true });
  });

  it("no route, arriving at a built airport: that airport stands in, but the page does not land on it as where the flight set out", () => {
    expect(mapFollowOrigin(null, at(33.68, -84.86, 9_000, -1_500, 95), AIRPORTS)).toEqual({ origin: atl, originKnown: false, landHere: false });
  });
});
