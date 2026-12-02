import { describe, expect, it } from "vitest";
import type { JourneyStatus } from "./journey-follow";
import { journeyView } from "./journey-view";

const cruise: JourneyStatus = {
  stage: "map",
  hex: "a4c2e7",
  callsign: "DAL1947",
  from: "ATL",
  to: "CLT",
  // 14:51 in Charlotte (EDT, UTC-4) on 30 September.
  progress: { flownNm: 112.4, toGoNm: 84.6, share: 0.5706, arrival: Date.UTC(2026, 8, 30, 18, 51, 20) },
  timeZone: "America/New_York",
  endLine: null,
  procedures: [],
  estimated: false,
  // 13 minutes along the line from 14:38:20: 14:51:20, the same estimate as the line's "about 13 min".
  landing: { line: "Landing CLT, likely runway 18C, about 13 min, 97 mi to go", arrivalMs: Date.UTC(2026, 8, 30, 18, 51, 20) },
  arrival: null,
  fix: { latitude: 34.6, longitude: -82.4, altitudeFt: 29_000, onGround: false, groundSpeedKt: 439.6, headingDeg: 63, verticalRateFpm: 0, callsign: "DAL1947", typeCode: "A321" },
};

describe("journeyView", () => {
  it("reads the journey as the panel prints it: the way flown, the Landing line, the arrival on its estimate in the destination's time", () => {
    expect(journeyView(cruise)).toEqual({
      callsign: "DAL1947",
      hex: cruise.hex,
      aircraft: "Airbus A321",
      airline: "Delta",
      registration: null,
      from: "ATL",
      to: "CLT",
      share: 0.5706,
      flown: "112 NM",
      // The Landing line says how far there is to go, along the line the map draws: no straight figure beside it.
      toGo: null,
      arrival: "14:51",
      phase: "Cruising",
      speed: "440 kt",
      altitude: "FL290",
      endLine: null,
      procedures: [],
      estimated: false,
      landing: "Landing CLT, likely runway 18C, about 13 min, 97 mi to go",
    });
  });

  it("names the aircraft on its own and the airline apart, with the hex its photo is asked by", () => {
    expect(journeyView(cruise)).toMatchObject({ aircraft: "Airbus A321", airline: "Delta", hex: cruise.hex });
    expect(journeyView({ ...cruise, fix: { ...cruise.fix!, typeCode: null } })!.aircraft).toBe("Type unknown");
  });

  it("carries the tail number when the feed sends one, for the airline's line", () => {
    expect(journeyView({ ...cruise, fix: { ...cruise.fix!, registration: "N301DV" } })!.registration).toBe("N301DV");
  });

  it("says when the map draws a dashed estimate of the way left", () => {
    expect(journeyView({ ...cruise, estimated: true })!.estimated).toBe(true);
  });

  it("takes the ETA from the Landing line's own estimate, so the clock and its minutes agree, whatever the straight way says", () => {
    // The straight way says 14:47; the line, which flies the approach's dogleg, 14:51.
    const view = journeyView({ ...cruise, progress: { ...cruise.progress!, arrival: Date.UTC(2026, 8, 30, 18, 47, 0) } })!;
    expect(view.arrival).toBe("14:51");
    // A line with no time in it (no ground speed worth one) has no clock either.
    expect(journeyView({ ...cruise, landing: { line: "Landing CLT, 97 mi to go", arrivalMs: null } })!.arrival).toBeNull();
  });

  it("keeps the straight figures, NM to go and the ETA straight to the field, where there is no Landing line", () => {
    const view = journeyView({ ...cruise, landing: null })!;
    expect(view.toGo).toBe("85 NM");
    expect(view.arrival).toBe("14:51");
  });

  it("carries the Landing line, and drops it once the way is done", () => {
    expect(journeyView({ ...cruise, landing: null })!.landing).toBeNull();
    expect(journeyView({ ...cruise, stage: "destination", fix: { ...cruise.fix!, onGround: true, altitudeFt: 0 } })!.landing).toBeNull();
    expect(journeyView({ ...cruise, arrival: { place: null, quiet: false } })!.landing).toBeNull();
  });

  it("carries the procedures drawn on the map, and a journey whose route names no origin shows none", () => {
    const view = journeyView({ ...cruise, from: null, procedures: ["Likely approach: ILS RWY 1L, from FAA CIFP cycle 2610"] })!;
    expect(view.procedures).toEqual(["Likely approach: ILS RWY 1L, from FAA CIFP cycle 2610"]);
    expect(view.from).toBeNull();
  });

  it("names the phase from what the aircraft is doing, and the height in feet below the flight levels", () => {
    const at = (altitudeFt: number, verticalRateFpm: number, onGround = false, groundSpeedKt = 250) => journeyView({ ...cruise, fix: { ...cruise.fix!, altitudeFt, verticalRateFpm, onGround, groundSpeedKt } })!;
    expect(at(12_340, 2_400)).toMatchObject({ phase: "Climbing", altitude: "12,300 ft" });
    expect(at(6_000, -1_200)).toMatchObject({ phase: "Descending", altitude: "6,000 ft" });
    expect(at(0, 0, true, 16)).toMatchObject({ phase: "Taxiing", altitude: "Ground" });
    expect(at(0, 0, true, 0)).toMatchObject({ phase: "At gate" });
  });

  it("says where it will end when that is not a gate, and estimates nothing it cannot", () => {
    const lost = journeyView({ ...cruise, to: null, timeZone: null, landing: null, endLine: "No route is known for this flight, so the journey ends on the map.", progress: { flownNm: 40, toGoNm: null, share: null, arrival: null } })!;
    expect(lost).toMatchObject({ to: null, share: null, toGo: null, arrival: null, endLine: "No route is known for this flight, so the journey ends on the map." });
  });

  it("says where the journey ended, at the gate it was read parked at or the one it went quiet by, and shows the flight at the gate either way", () => {
    const taxiing = { ...cruise.fix!, altitudeFt: 0, onGround: true, verticalRateFpm: 0 };
    const arrived = (arrival: JourneyStatus["arrival"], groundSpeedKt: number) => journeyView({ ...cruise, stage: "arrived", arrival, to: "CLT", fix: { ...taxiing, groundSpeedKt } })!;
    expect(arrived({ place: { kind: "gate", ref: "B12" }, quiet: false }, 0)).toMatchObject({ phase: "At gate", endLine: "Arrived at gate B12." });
    expect(arrived({ place: { kind: "stand", ref: "7" }, quiet: false }, 0).endLine).toBe("Arrived at stand 7.");
    expect(arrived({ place: null, quiet: false }, 0)).toMatchObject({ phase: "Arrived", endLine: "Arrived." });
    expect(arrived({ place: { kind: "stand", ref: "7" }, quiet: false }, 0).phase).toBe("At stand");
    expect(arrived({ place: { kind: "gate", ref: "B12" }, quiet: true }, 0)).toMatchObject({ phase: "At gate", endLine: "Arrived at gate B12. Its transponder went quiet there." });
    expect(arrived({ place: null, quiet: true }, 0)).toMatchObject({ phase: "Arrived", endLine: "Arrived. Its transponder went quiet on the ground." });
    // Still said at the gate when the last speed heard was a taxi's.
    expect(arrived({ place: { kind: "gate", ref: "B12" }, quiet: true }, 4).phase).toBe("At gate");
    // Arrived is the whole way: no distance left to the airport's reference point, no estimate, a full bar.
    expect(arrived({ place: { kind: "gate", ref: "B12" }, quiet: true }, 0)).toMatchObject({ toGo: null, arrival: null, share: 1, flown: "112 NM" });
  });

  it("drops the distance left and the estimate once the flight is down at its destination, before it has arrived", () => {
    const rolling = { ...cruise.fix!, altitudeFt: 0, onGround: true, verticalRateFpm: 0, groundSpeedKt: 13 };
    expect(journeyView({ ...cruise, stage: "destination", fix: rolling })).toMatchObject({ phase: "Taxiing", toGo: null, arrival: null, share: 1 });
    // Still in the air on final, it keeps them: the Landing line and its ETA, or the straight figures with no line.
    expect(journeyView({ ...cruise, stage: "destination" })).toMatchObject({ landing: cruise.landing!.line, arrival: "14:51", share: 0.5706 });
    expect(journeyView({ ...cruise, stage: "destination", landing: null })).toMatchObject({ toGo: "85 NM", arrival: "14:51", share: 0.5706 });
  });

  it("has nothing to show before the aircraft is first read", () => {
    expect(journeyView({ ...cruise, fix: null, progress: null })).toBeNull();
  });
});
