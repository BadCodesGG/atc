import { afterEach, describe, expect, it, vi } from "vitest";

import { airportByCode } from "./airports";
import { clockFace, clockFormat, shownClock, zoneAbbreviation } from "./clock";

const JAN = Date.UTC(2026, 0, 15, 21, 47);
const JUL = Date.UTC(2026, 6, 1, 21, 47);
const zoneOf = (code: string) => airportByCode(code)!.timeZone;

describe("zoneAbbreviation", () => {
  it("names the zone as it reads at that moment, daylight time included", () => {
    expect(zoneAbbreviation(Date.UTC(2026, 6, 1, 12), "America/New_York")).toBe("EDT");
    expect(zoneAbbreviation(Date.UTC(2026, 0, 15, 12), "America/New_York")).toBe("EST");
    // Arizona keeps standard time all year.
    expect(zoneAbbreviation(Date.UTC(2026, 6, 1, 12), "America/Phoenix")).toBe("MST");
    expect(zoneAbbreviation(Date.UTC(2026, 6, 1, 12), "Pacific/Honolulu")).toBe("HST");
  });

  describe("where the browser names a zone by its offset", () => {
    afterEach(() => vi.restoreAllMocks());
    const named = (value: string) => {
      vi.spyOn(Intl.DateTimeFormat.prototype, "formatToParts").mockReturnValue([{ type: "timeZoneName", value }]);
      return zoneAbbreviation(JAN, "Europe/London");
    };

    it("reads GMT for an offset of nothing (Chrome 159 says GMT+0 for London in winter)", () => {
      expect(named("GMT+0")).toBe("GMT");
      expect(named("GMT-0")).toBe("GMT");
      expect(named("GMT+00:00")).toBe("GMT");
    });

    it("keeps any other offset, and a name", () => {
      for (const zone of ["GMT+1", "GMT-3", "GMT+5:30", "GMT+10", "GMT", "BST", "UTC"]) expect(named(zone)).toBe(zone);
    });
  });
});

describe("clockFormat", () => {
  it("writes the first hour after midnight as 00, never 24", () => {
    expect(clockFormat("UTC").format(new Date(Date.UTC(2026, 0, 1, 0, 5)))).toBe("00:05");
    expect(clockFormat("America/New_York").format(new Date(Date.UTC(2026, 0, 1, 5, 0)))).toBe("00:00");
    expect(clockFormat("UTC").resolvedOptions().hourCycle).toBe("h23");
  });

  it("writes the evening in 24-hour time", () => {
    expect(clockFormat("UTC").format(new Date(Date.UTC(2026, 0, 1, 23, 59)))).toBe("23:59");
  });
});

describe("clockFace", () => {
  it("names the airport's zone in a Diorama, as the airport's own time", () => {
    expect(clockFace(JAN, zoneOf("atl"), "airport")).toEqual({ time: "16:47", zone: "EST", title: "Local time at the airport (EST)" });
  });

  it("names the reader's zone on the map, as the reader's own time", () => {
    expect(clockFace(JAN, "Europe/London", "reader")).toEqual({ time: "21:47", zone: "GMT", title: "Your local time (GMT)" });
  });

  it("keeps Anchorage, Honolulu and San Juan in their own zones in a Diorama", () => {
    expect(clockFace(JAN, zoneOf("anc"), "airport")).toMatchObject({ time: "12:47", zone: "AKST" });
    expect(clockFace(JUL, zoneOf("anc"), "airport")).toMatchObject({ time: "13:47", zone: "AKDT" });
    expect(clockFace(JAN, zoneOf("hnl"), "airport")).toMatchObject({ time: "11:47", zone: "HST" });
    expect(clockFace(JUL, zoneOf("hnl"), "airport")).toMatchObject({ time: "11:47", zone: "HST" });
    expect(clockFace(JAN, zoneOf("sju"), "airport")).toMatchObject({ time: "17:47", zone: "AST" });
    expect(clockFace(JUL, zoneOf("sju"), "airport")).toMatchObject({ time: "17:47", zone: "AST" });
  });
});

describe("shownClock", () => {
  const diorama = clockFace(JAN, zoneOf("anc"), "airport");
  const reader = { nowMs: JAN, timeZone: "America/New_York" };

  it("shows the reader's time and zone on the map, whichever airport was last on show", () => {
    expect(shownClock({ onMap: true, diorama, reader })).toEqual({ time: "16:47", zone: "EST", title: "Your local time (EST)" });
  });

  it("shows the airport's time and zone in a Diorama", () => {
    expect(shownClock({ onMap: false, diorama, reader })).toBe(diorama);
  });

  it("switches at once, map to airport and back", () => {
    const faces = [true, false, true].map((onMap) => shownClock({ onMap, diorama, reader }).title);
    expect(faces).toEqual(["Your local time (EST)", "Local time at the airport (AKST)", "Your local time (EST)"]);
  });

  it("shows no time on the map before the page knows the reader's clock (the server's render)", () => {
    expect(shownClock({ onMap: true, diorama, reader: null })).toEqual({ time: "--:--", zone: "", title: "" });
  });
});
