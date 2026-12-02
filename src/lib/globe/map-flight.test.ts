import { describe, expect, it } from "vitest";
import { isFlight, lostNote, type MapFlight, mapFlightCard, markLost, soughtStep } from "./map-flight";

const flight: MapFlight = {
  id: "a0540a",
  callsign: "DAL1601",
  typeCode: "A321",
  altitudeFt: 30_000,
  onGround: false,
  speedKt: 485,
  headingDeg: 257,
  verticalRateFpm: 0,
  route: { origin: { code: "ATL", city: "Atlanta", country: "US" }, destination: { code: "DFW", city: "Dallas-Fort Worth", country: "US" } },
  estimated: true,
  lostAt: null,
};

describe("mapFlightCard", () => {
  it("prints what the diorama's card prints, from what the map knows", () => {
    expect(mapFlightCard(flight)).toMatchObject({
      id: "a0540a",
      callsign: "DAL1601",
      operator: "Delta · Airbus A321",
      speed: "485 kt",
      heading: "257°",
      altitude: "FL300",
      direction: "outbound",
      state: "parked",
    });
  });

  it("names the aircraft on its own line's terms, and the airline apart", () => {
    expect(mapFlightCard(flight)).toMatchObject({ aircraft: "Airbus A321", airline: "Delta" });
    expect(mapFlightCard({ ...flight, typeCode: null }).aircraft).toBe("Type unknown");
  });

  it("colours the badge by the phase, as the journey's card does", () => {
    expect(mapFlightCard({ ...flight, verticalRateFpm: 2000 }).state).toBe("departing");
    expect(mapFlightCard({ ...flight, verticalRateFpm: -2000 }).state).toBe("arriving");
  });

  it("keeps the last figures of a lost flight, with a neutral badge", () => {
    const lost = markLost({ ...flight, verticalRateFpm: 2000 }, 1_700_000_000_000);
    expect(mapFlightCard(lost)).toMatchObject({ speed: "485 kt", altitude: "FL300", state: "parked" });
  });

  it("falls back on the hex for a callsign, and says nothing of what it does not know", () => {
    const card = mapFlightCard({ ...flight, callsign: null, typeCode: null, speedKt: null, headingDeg: null, route: null, altitudeFt: 4_300 });
    expect(card).toMatchObject({ callsign: "A0540A", operator: "", speed: "—", heading: "—", altitude: "4,300 ft", route: null, direction: null });
  });
});

describe("markLost", () => {
  it("stamps when the aircraft left the feed, once: a later call keeps the first time", () => {
    const lost = markLost(flight, 1000);
    expect(lost).toMatchObject({ lostAt: 1000, callsign: "DAL1601" });
    expect(markLost(lost, 5000)).toBe(lost);
    expect(flight.lostAt).toBeNull();
  });

  it("says when it was last seen, only once it is lost, on the clock it is handed", () => {
    // The time bar's clock: the airport's own time zone, whatever the reader's is.
    const atlanta = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/New_York" });
    expect(lostNote(flight, atlanta)).toBeNull();
    // 18:25 UTC on 1 October is 14:25 in Atlanta (EDT).
    expect(lostNote(markLost(flight, Date.UTC(2026, 9, 1, 18, 25)), atlanta)).toBe("Not in the feed now. Last seen 14:25.");
  });
});

describe("isFlight", () => {
  const aircraft = { id: "a4097b", callsign: "N3596W" };

  it("knows a flight by its hex where it has one, whatever it sends", () => {
    expect(isFlight(aircraft, { hex: "a4097b", callsign: "OTHER1" })).toBe(true);
    expect(isFlight(aircraft, { hex: "a1b2c3", callsign: "N3596W" })).toBe(false);
  });

  it("knows it by the callsign it sends, or its hex upper-cased where it sends none, when no hex is given", () => {
    expect(isFlight(aircraft, { hex: null, callsign: "n3596w" })).toBe(true);
    expect(isFlight({ id: "a4097b", callsign: null }, { hex: null, callsign: "A4097B" })).toBe(true);
    expect(isFlight(aircraft, { hex: null, callsign: "DAL1" })).toBe(false);
  });

  it("knows nothing by nothing", () => {
    expect(isFlight(aircraft, { hex: null, callsign: null })).toBe(false);
  });
});

describe("soughtStep", () => {
  const sought = { hex: "a4097b", callsign: "N3596W" };
  const found = { id: "a4097b", callsign: "N3596W" };

  it("does nothing while nothing is sought, or nothing is selected yet", () => {
    expect(soughtStep(null, found, true)).toBe("idle");
    expect(soughtStep(sought, null, true)).toBe("idle");
  });

  it("lets go when the reader has selected another flight", () => {
    expect(soughtStep(sought, { id: "a1b2c3", callsign: "DAL1" }, true)).toBe("drop");
  });

  it("waits, to look again, while the sought flight is selected but not drawn yet", () => {
    expect(soughtStep(sought, found, false)).toBe("wait");
  });

  it("follows the sought flight once it is selected and drawn", () => {
    expect(soughtStep(sought, found, true)).toBe("follow");
  });
});
