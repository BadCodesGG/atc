import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { JourneyView } from "@/lib/journey-view";
import { JourneyPanel } from "./cards";

const cruise: JourneyView = {
  callsign: "DAL1947",
  hex: "a4c2e7",
  aircraft: "Airbus A321",
  airline: "Delta",
  registration: null,
  from: "ATL",
  to: "CLT",
  share: 0.5706,
  flown: "112 NM",
  toGo: null,
  arrival: "14:51",
  phase: "Cruising",
  speed: "440 kt",
  altitude: "FL290",
  endLine: null,
  procedures: [],
  estimated: false,
  landing: "Landing CLT, likely runway 18C, about 13 min, 97 mi to go",
};

describe("JourneyPanel", () => {
  // The panel is on the Journey card and on the flight card a followed flight has in a Diorama: both say how far is left.
  it("says the distance to go on the Landing line where there is one, and no straight figure beside it", () => {
    const html = renderToStaticMarkup(<JourneyPanel journey={cruise} />);
    expect(html).toContain("data-landing");
    expect(html).toContain("97 mi to go");
    expect(html).not.toContain("NM to go");
  });

  it("says the straight distance to go with no Landing line", () => {
    const html = renderToStaticMarkup(<JourneyPanel journey={{ ...cruise, landing: null, toGo: "85 NM" }} />);
    expect(html).not.toContain("data-landing");
    expect(html).toContain("85 NM to go");
  });
});
