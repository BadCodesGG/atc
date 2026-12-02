import { describe, expect, it } from "vitest";
import { aircraftLabel, aircraftNames, airlineCode, airlineName, airlineNameOf, familyName, typeFamily, typeName } from "./flight-names";

describe("airlineName", () => {
  it("names the operator from the callsign's ICAO prefix", () => {
    expect(airlineName("DAL3118")).toBe("Delta");
    expect(airlineName("EDV5051")).toBe("Endeavor Air");
  });

  it("returns null for a registration or an unknown prefix", () => {
    expect(airlineName("N744WG")).toBeNull();
    expect(airlineName("ZZZ12")).toBeNull();
    expect(airlineName(null)).toBeNull();
  });
});

describe("typeName", () => {
  it("spells out a known ICAO type designator", () => {
    expect(typeName("B712")).toBe("Boeing 717-200");
    expect(typeName("A21N")).toBe("Airbus A321neo");
  });

  it("falls back to the designator itself", () => {
    expect(typeName("ZZ99")).toBe("ZZ99");
    expect(typeName(null)).toBeNull();
  });

  it("names common private aircraft, helicopters, business jets and military types by their ICAO designator", () => {
    expect(typeName("C172")).toBe("Cessna 172");
    expect(typeName("P28A")).toBe("Piper PA-28");
    expect(typeName("SR22")).toBe("Cirrus SR22");
    expect(typeName("EC35")).toBe("Airbus H135");
    expect(typeName("R66")).toBe("Robinson R66");
    expect(typeName("C68A")).toBe("Cessna Citation Latitude");
    expect(typeName("GLF6")).toBe("Gulfstream G650");
    expect(typeName("C17")).toBe("Boeing C-17 Globemaster III");
    expect(typeName("K35R")).toBe("Boeing KC-135 Stratotanker");
  });

  it("names a designator that covers several models by their family, not by one of them", () => {
    expect(typeName("CL60")).toBe("Bombardier Challenger 600 series");
    expect(typeName("E545")).toBe("Embraer Legacy 450 or Praetor 500");
  });
});

describe("aircraftLabel", () => {
  it("is the type's plain name, the code when unknown, and \"Type unknown\" with no type", () => {
    expect(aircraftLabel("C172")).toBe("Cessna 172");
    expect(aircraftLabel("ZZ99")).toBe("ZZ99");
    expect(aircraftLabel(null)).toBe("Type unknown");
  });
});

describe("aircraftNames", () => {
  it("is what a card says of the aircraft and who flies it, from the callsign and the type", () => {
    expect(aircraftNames("DAL3118", "B712")).toEqual({ aircraft: "Boeing 717-200", airline: "Delta" });
    expect(aircraftNames("N744WG", null)).toEqual({ aircraft: "Type unknown", airline: null });
  });
});

describe("the new names leave the filter alone", () => {
  it("keeps a type outside the families keyed by its own code", () => {
    expect(typeFamily("C172")?.key).toBe("C172");
    expect(familyName("C172")).toBe("Cessna 172");
    expect(familyName("B737")).toBe("Boeing 737");
    expect(typeFamily("R44")).toEqual({ key: "R44", name: "Robinson R44" });
    expect(typeFamily("B738")).toEqual({ key: "B737", name: "Boeing 737" });
  });
});

describe("airlineCode", () => {
  it("reads the ICAO prefix of an airline callsign, known or not", () => {
    expect(airlineCode("DAL3118")).toBe("DAL");
    expect(airlineCode("ZZZ12")).toBe("ZZZ");
  });

  it("returns null for a registration, a bare hex or nothing", () => {
    expect(airlineCode("N744WG")).toBeNull();
    expect(airlineCode("A40694")).toBeNull();
    expect(airlineCode(null)).toBeNull();
  });
});

describe("airlineNameOf", () => {
  it("names a known prefix and returns null for any other", () => {
    expect(airlineNameOf("DAL")).toBe("Delta");
    expect(airlineNameOf("ZZZ")).toBeNull();
  });
});

describe("typeFamily", () => {
  it("groups the variants of a type the way the card names them", () => {
    expect(typeFamily("B738")).toEqual({ key: "B737", name: "Boeing 737" });
    expect(typeFamily("B39M")).toEqual({ key: "B737", name: "Boeing 737" });
    expect(typeFamily("A21N")).toEqual({ key: "A320", name: "Airbus A320 family" });
    expect(typeFamily("E75L")?.key).toBe("EJET");
  });

  it("makes a type outside the families a family of its own, keyed by its code and named as the card names it", () => {
    expect(typeFamily("C172")).toEqual({ key: "C172", name: "Cessna 172" });
    expect(typeFamily("ZZ99")).toEqual({ key: "ZZ99", name: "ZZ99" });
  });

  it("is null when there is no type", () => {
    expect(typeFamily(null)).toBeNull();
    expect(typeFamily("")).toBeNull();
  });
});
