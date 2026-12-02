/**
 * Plain names for the two codes a transponder gives away: the operator's ICAO prefix at the start of
 * the callsign, and the ICAO aircraft type designator. Only the operators and types common at the
 * airports the app shows; anything else falls back to the code itself.
 */

const AIRLINES: Record<string, string> = {
  AAL: "American",
  ASA: "Alaska",
  ASH: "Mesa",
  AFR: "Air France",
  BAW: "British Airways",
  DAL: "Delta",
  EDV: "Endeavor Air",
  ENY: "Envoy",
  FDX: "FedEx",
  FFT: "Frontier",
  JBU: "JetBlue",
  KLM: "KLM",
  NKS: "Spirit",
  RPA: "Republic",
  SKW: "SkyWest",
  SWA: "Southwest",
  UAL: "United",
  UPS: "UPS",
  VIR: "Virgin Atlantic",
  DLH: "Lufthansa",
  AAY: "Allegiant",
  GJS: "GoJet",
  JIA: "PSA",
  PDT: "Piedmont",
  AMX: "Aeroméxico",
  KAL: "Korean Air",
  QTR: "Qatar Airways",
  ETD: "Etihad",
  UAE: "Emirates",
  THY: "Turkish Airlines",
};

const TYPES: Record<string, string> = {
  A319: "Airbus A319",
  A320: "Airbus A320",
  A20N: "Airbus A320neo",
  A321: "Airbus A321",
  A21N: "Airbus A321neo",
  A332: "Airbus A330-200",
  A333: "Airbus A330-300",
  A339: "Airbus A330-900",
  A359: "Airbus A350-900",
  A35K: "Airbus A350-1000",
  A388: "Airbus A380",
  B712: "Boeing 717-200",
  B737: "Boeing 737-700",
  B738: "Boeing 737-800",
  B739: "Boeing 737-900",
  B38M: "Boeing 737 MAX 8",
  B39M: "Boeing 737 MAX 9",
  B752: "Boeing 757-200",
  B753: "Boeing 757-300",
  B763: "Boeing 767-300",
  B764: "Boeing 767-400",
  B772: "Boeing 777-200",
  B77W: "Boeing 777-300ER",
  B788: "Boeing 787-8",
  B789: "Boeing 787-9",
  BCS1: "Airbus A220-100",
  BCS3: "Airbus A220-300",
  CRJ2: "Bombardier CRJ200",
  CRJ7: "Bombardier CRJ700",
  CRJ9: "Bombardier CRJ900",
  E170: "Embraer 170",
  E75L: "Embraer 175",
  E75S: "Embraer 175",
  E190: "Embraer 190",
  MD11: "McDonnell Douglas MD-11",
  R44: "Robinson R44",
  // Below, each designator checked against ICAO Doc 8643's type list (doc8643.icao.int, 2026-12-01); where one
  // designator covers several models, the name is the family's ("Challenger 600 series"), not one member's.
  // Private and training aircraft.
  C150: "Cessna 150",
  C152: "Cessna 152",
  C172: "Cessna 172",
  C182: "Cessna 182",
  C206: "Cessna 206",
  C208: "Cessna 208 Caravan",
  C210: "Cessna 210",
  P28A: "Piper PA-28",
  P28R: "Piper PA-28R Arrow",
  PA32: "Piper PA-32",
  PA34: "Piper PA-34 Seneca",
  PA44: "Piper PA-44 Seminole",
  PA46: "Piper PA-46 Malibu",
  SR20: "Cirrus SR20",
  SR22: "Cirrus SR22",
  S22T: "Cirrus SR22T",
  SF50: "Cirrus Vision Jet",
  BE35: "Beechcraft Bonanza",
  BE36: "Beechcraft Bonanza A36",
  BE58: "Beechcraft Baron",
  BE9L: "Beechcraft King Air 90",
  BE20: "Beechcraft King Air 200",
  B350: "Beechcraft King Air 350",
  DA40: "Diamond DA40",
  DA42: "Diamond DA42",
  DA62: "Diamond DA62",
  M20P: "Mooney M20",
  PC12: "Pilatus PC-12",
  TBM7: "Daher TBM 700",
  TBM8: "Daher TBM 850",
  TBM9: "Daher TBM 900 series",
  // Helicopters.
  R22: "Robinson R22",
  R66: "Robinson R66",
  EC30: "Airbus H130",
  EC35: "Airbus H135",
  EC45: "Airbus H145",
  AS50: "Airbus H125",
  B06: "Bell 206",
  B407: "Bell 407",
  B412: "Bell 412",
  B429: "Bell 429",
  S76: "Sikorsky S-76",
  A109: "Leonardo AW109",
  A139: "Leonardo AW139",
  A169: "Leonardo AW169",
  H60: "Sikorsky UH-60 Black Hawk",
  H47: "Boeing CH-47 Chinook",
  V22: "Bell Boeing V-22 Osprey",
  // Business jets.
  C510: "Cessna Citation Mustang",
  C525: "Cessna CitationJet",
  C25A: "Cessna Citation CJ2",
  C25B: "Cessna Citation CJ3",
  C25C: "Cessna Citation CJ4",
  C550: "Cessna Citation II",
  C560: "Cessna Citation V",
  C56X: "Cessna Citation Excel",
  C680: "Cessna Citation Sovereign",
  C68A: "Cessna Citation Latitude",
  C700: "Cessna Citation Longitude",
  C750: "Cessna Citation X",
  E50P: "Embraer Phenom 100",
  E55P: "Embraer Phenom 300",
  E545: "Embraer Legacy 450 or Praetor 500",
  E550: "Embraer Legacy 500 or Praetor 600",
  GLF4: "Gulfstream IV",
  GLF5: "Gulfstream V or G550",
  GLF6: "Gulfstream G650",
  G280: "Gulfstream G280",
  GLEX: "Bombardier Global Express",
  GL5T: "Bombardier Global 5000",
  GL7T: "Bombardier Global 7500",
  CL30: "Bombardier Challenger 300",
  CL35: "Bombardier Challenger 350",
  CL60: "Bombardier Challenger 600 series",
  LJ35: "Learjet 35",
  LJ45: "Learjet 45",
  LJ60: "Learjet 60",
  LJ75: "Learjet 75",
  F2TH: "Dassault Falcon 2000",
  F900: "Dassault Falcon 900",
  FA50: "Dassault Falcon 50",
  FA7X: "Dassault Falcon 7X",
  FA8X: "Dassault Falcon 8X",
  H25B: "Hawker 800 series",
  BE40: "Beechjet 400",
  HDJT: "HondaJet",
  PC24: "Pilatus PC-24",
  // Military.
  C130: "Lockheed C-130 Hercules",
  C30J: "Lockheed C-130J Super Hercules",
  C17: "Boeing C-17 Globemaster III",
  C5M: "Lockheed C-5M Super Galaxy",
  K35R: "Boeing KC-135 Stratotanker",
  A400: "Airbus A400M",
  P8: "Boeing P-8 Poseidon",
  B52: "Boeing B-52",
  F16: "General Dynamics F-16",
  F15: "McDonnell Douglas F-15",
  F35: "Lockheed Martin F-35",
  T38: "Northrop T-38 Talon",
};

/** The ICAO airline prefix of a callsign such as "DAL3118" ("DAL"), or null for a registration or anything else. */
export function airlineCode(callsign: string | null): string | null {
  return callsign?.match(/^([A-Z]{3})\d/)?.[1] ?? null;
}

/** The operator behind an ICAO airline prefix, or null when the prefix is not one this table knows. */
export function airlineNameOf(code: string): string | null {
  return AIRLINES[code] ?? null;
}

/** The operator behind an airline callsign such as "DAL3118", or null for a registration or an unknown prefix. */
export function airlineName(callsign: string | null): string | null {
  const code = airlineCode(callsign);
  return code ? airlineNameOf(code) : null;
}

export function typeName(typeCode: string | null): string | null {
  if (!typeCode) return null;
  return TYPES[typeCode] ?? typeCode;
}

/** What a card says the aircraft is: the type's plain name, the code when the table does not know it, "Type unknown" when the feed sends none. */
export function aircraftLabel(typeCode: string | null): string {
  return typeName(typeCode) ?? "Type unknown";
}

/** What every card says of the aircraft and who flies it: the type for its own line, and the airline when the callsign names one. */
export function aircraftNames(callsign: string | null, typeCode: string | null): { aircraft: string; airline: string | null } {
  return { aircraft: aircraftLabel(typeCode), airline: airlineName(callsign) };
}

/** The type families the filter groups aircraft by, named as the card names the types: key (as it goes in an address), name, and the ICAO designators in it. */
const FAMILIES: [key: string, name: string, types: string[]][] = [
  ["A220", "Airbus A220", ["BCS1", "BCS3"]],
  ["A320", "Airbus A320 family", ["A319", "A320", "A20N", "A321", "A21N"]],
  ["A330", "Airbus A330", ["A332", "A333", "A339"]],
  ["A350", "Airbus A350", ["A359", "A35K"]],
  ["A380", "Airbus A380", ["A388"]],
  ["B717", "Boeing 717", ["B712"]],
  ["B737", "Boeing 737", ["B737", "B738", "B739", "B38M", "B39M"]],
  ["B757", "Boeing 757", ["B752", "B753"]],
  ["B767", "Boeing 767", ["B763", "B764"]],
  ["B777", "Boeing 777", ["B772", "B77W"]],
  ["B787", "Boeing 787", ["B788", "B789"]],
  ["CRJ", "Bombardier CRJ", ["CRJ2", "CRJ7", "CRJ9"]],
  ["EJET", "Embraer E-Jet", ["E170", "E75L", "E75S", "E190"]],
  ["MD11", "McDonnell Douglas MD-11", ["MD11"]],
  ["R44", "Robinson R44", ["R44"]],
];

const FAMILY_OF = new Map(FAMILIES.flatMap(([key, name, types]) => types.map((t) => [t, { key, name }] as const)));

/**
 * The family an ICAO type designator belongs to, for grouping: "B738" and "B39M" are both the Boeing
 * 737. A type outside the families is a family of its own, keyed by its code (as an address has it) and
 * named as the card names it ("Cessna 172", or the code itself). Null when there is no type.
 */
export function typeFamily(typeCode: string | null): { key: string; name: string } | null {
  if (!typeCode) return null;
  return FAMILY_OF.get(typeCode) ?? { key: typeCode.toUpperCase(), name: typeName(typeCode) ?? typeCode };
}

/** The name of a type family by its key; for a type of its own, the type's name, else the key itself. */
export function familyName(key: string): string {
  return FAMILIES.find(([k]) => k === key)?.[1] ?? typeName(key) ?? key;
}
