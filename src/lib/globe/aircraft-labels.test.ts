import { describe, expect, it } from "vitest";
import { AircraftLabels, aircraftLabel, clearSide, DETAIL_HOLD_S, labelReach } from "./aircraft-labels";

const jet = { id: "a37fb0", callsign: "JBU1897", registration: "N982JB", typeCode: "B738", category: "A3", onGround: false, altitudeFt: 11_240 };

describe("(c) an aircraft's label", () => {
  it("names it by its callsign, then its registration, then its hex", () => {
    expect(aircraftLabel(jet).label).toBe("JBU1897");
    expect(aircraftLabel({ ...jet, callsign: null }).label).toBe("N982JB");
    expect(aircraftLabel({ ...jet, callsign: null, registration: null }).label).toBe("A37FB0");
    expect(aircraftLabel({ ...jet, callsign: null, registration: undefined }).label).toBe("A37FB0");
  });

  it("says its type and height in the card's own words and units", () => {
    expect(aircraftLabel(jet).detail).toBe("Boeing 737-800 · 11,200 ft");
    expect(aircraftLabel({ ...jet, altitudeFt: 36_000 }).detail).toBe("Boeing 737-800 · FL360");
    expect(aircraftLabel({ ...jet, onGround: true, altitudeFt: 0 }).detail).toBe("Boeing 737-800 · Ground");
    expect(aircraftLabel({ ...jet, typeCode: null }).detail).toBe("11,200 ft");
  });

  it("says a ground vehicle is one, as the airport's card does, never its type code", () => {
    for (const typeCode of ["SERV", "GRND", "TWR"]) expect(aircraftLabel({ ...jet, callsign: "OPS12", typeCode, onGround: true })).toEqual({ label: "OPS12", detail: "Ground vehicle" });
    expect(aircraftLabel({ ...jet, callsign: null, registration: null, typeCode: null, category: "C2", onGround: true })).toEqual({ label: "A37FB0", detail: "Ground vehicle" });
    expect(aircraftLabel({ ...jet, callsign: "RESCUE1", typeCode: "EMER", onGround: true }).detail).toBe("Emergency vehicle");
    expect(aircraftLabel({ ...jet, callsign: "RESCUE1", typeCode: null, category: "C1", onGround: true }).detail).toBe("Emergency vehicle");
  });
});

describe("(c, h) the labels kept between frames", () => {
  it("are the same object while nothing on them changes: nothing is written again for a frame", () => {
    const labels = new AircraftLabels();
    const first = labels.of(jet, 0);
    expect(labels.of({ ...jet, altitudeFt: 11_210 }, 1)).toBe(first);
    expect(labels.of({ ...jet }, 1000)).toBe(first);
  });

  it("follow a climb in steps: a new height is written DETAIL_HOLD_S after the last", () => {
    const labels = new AircraftLabels();
    labels.of(jet, 0);
    expect(labels.of({ ...jet, altitudeFt: 11_500 }, DETAIL_HOLD_S - 1).detail).toBe("Boeing 737-800 · 11,200 ft");
    expect(labels.of({ ...jet, altitudeFt: 11_600 }, DETAIL_HOLD_S).detail).toBe("Boeing 737-800 · 11,600 ft");
  });

  it("take a new callsign, type or landing at once", () => {
    const labels = new AircraftLabels();
    labels.of(jet, 0);
    expect(labels.of({ ...jet, callsign: "JBU9" }, 1).label).toBe("JBU9");
    expect(labels.of({ ...jet, callsign: "JBU9", typeCode: "A320" }, 2).detail).toBe("Airbus A320 · 11,200 ft");
    expect(labels.of({ ...jet, callsign: "JBU9", typeCode: "A320", onGround: true }, 3).detail).toBe("Airbus A320 · Ground");
  });

  it("forget an aircraft that has gone", () => {
    const labels = new AircraftLabels();
    labels.of(jet, 0);
    labels.of({ ...jet, id: "b", callsign: "DAL1" }, 0);
    labels.sweep(new Set(["b"]));
    expect(labels.size).toBe(1);
  });
});

describe("(e) the side of the aircraft the selected or followed flight's label stands on", () => {
  const label = { label: "JBU1897", detail: "Boeing 737-800 · 11,200 ft" };

  it("is the right with nothing there", () => {
    expect(clearSide(label, [], null)).toBe("right");
    // Nothing as far off as its reach is under it, however long it is.
    const long = { label: "DAL1", detail: "x".repeat(60) };
    expect(labelReach(long)).toBeGreaterThan(labelReach(label));
    for (const l of [label, long]) for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]]) expect(clearSide(l, [{ x: d[0] * labelReach(l), y: d[1] * labelReach(l) }], "right")).toBe("right");
  });

  it("is the first with no other aircraft under the label", () => {
    expect(clearSide(label, [{ x: 60, y: 2 }], null)).toBe("left");
    expect(clearSide(label, [{ x: 60, y: 2 }, { x: -60, y: 0 }], null)).toBe("below");
    expect(clearSide(label, [{ x: 60, y: 2 }, { x: -60, y: 0 }, { x: 10, y: 34 }], null)).toBe("above");
  });

  it("stays where it is while that is clear, so it does not jump from side to side", () => {
    expect(clearSide(label, [], "below")).toBe("below");
    expect(clearSide(label, [{ x: 0, y: 34 }], "below")).toBe("right");
  });

  it("is the one that covers fewest when every side has an aircraft", () => {
    const crowd = [{ x: 60, y: 0 }, { x: 90, y: 4 }, { x: -60, y: 0 }, { x: -80, y: 0 }, { x: 0, y: 34 }, { x: 0, y: -34 }, { x: 8, y: -34 }];
    expect(clearSide(label, crowd, null)).toBe("below");
  });
});
