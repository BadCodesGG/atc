import { describe, expect, it } from "vitest";
import { pickOutcome } from "./airport-picker";

describe("pickOutcome: what a row picked in the airport picker does", () => {
  it("picks another airport, from its Diorama or the map", () => {
    expect(pickOutcome("btp", "atl", false)).toBe("pick");
    expect(pickOutcome("btp", "atl", true)).toBe("pick");
  });

  it("only closes on the airport whose Diorama is on show: there is nowhere to go", () => {
    expect(pickOutcome("atl", "atl", false)).toBe("close");
  });

  it("picks the current airport on the World map, so the map lands on its Diorama (a map-first load has ATL current)", () => {
    expect(pickOutcome("atl", "atl", true)).toBe("pick");
  });
});
