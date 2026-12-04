import { describe, expect, it } from "vitest";
import type { FlightCard } from "./traffic-view";
import { arrivedCard, heldDrawn, landing, landingLine, lineMetres, selectedOf } from "./journey-card";

const entry = (id: string) => ({ aircraft: { id } });
const [a, b, c] = [entry("aaaaaa"), entry("bbbbbb"), entry("cccccc")];
const card: FlightCard = { id: "aaaaaa", callsign: "DAL1947", aircraft: "Airbus A321", airline: "Delta", state: "taxiing", headline: "Taxiing", tag: "Taxiing · 4 kt", speed: "4 kt", heading: "180°", altitude: "Ground", route: null, direction: "inbound", gate: null };

describe("selectedOf", () => {
  it("is what the reader picked, else the featured flight, with no journey", () => {
    expect(selectedOf({ entries: [a, b], picked: "bbbbbb", featured: a, journey: null, held: null })).toBe(b);
    expect(selectedOf({ entries: [a, b], picked: "dddddd", featured: a, journey: null, held: null })).toBe(a);
    expect(selectedOf({ entries: [a, b], picked: null, featured: a, journey: null, held: null })).toBe(a);
    expect(selectedOf({ entries: [], picked: null, featured: null, journey: null, held: null })).toBeNull();
  });

  it("is the followed flight whenever a journey is on and the diorama has it, whatever was picked before", () => {
    expect(selectedOf({ entries: [a, b, c], picked: "bbbbbb", featured: c, journey: { hex: "aaaaaa" }, held: null })).toBe(a);
  });

  it("is never another flight while a journey's own has not reached this diorama's feed: a destination already on show opens on its featured flight otherwise", () => {
    // Nothing picked here (the page has shown this airport since before the journey began), the flight not yet in this feed.
    expect(selectedOf({ entries: [b, c], picked: null, featured: c, journey: { hex: "aaaaaa" }, held: null })).toBeNull();
    expect(selectedOf({ entries: [b, c], picked: "bbbbbb", featured: c, journey: { hex: "aaaaaa" }, held: null })).toBeNull();
  });

  it("is the flight as it was last drawn while a gap in the feed has lost it, so its card stays", () => {
    expect(selectedOf({ entries: [b, c], picked: "aaaaaa", featured: c, journey: { hex: "aaaaaa" }, held: a })).toBe(a);
    // A flight held from an earlier journey is not this one's.
    expect(selectedOf({ entries: [b, c], picked: "aaaaaa", featured: c, journey: { hex: "aaaaaa" }, held: b })).toBeNull();
    // Nor does a held flight outlast its journey.
    expect(selectedOf({ entries: [b, c], picked: "aaaaaa", featured: c, journey: null, held: a })).toBe(c);
  });
});

describe("heldDrawn", () => {
  const journey = { hex: "aaaaaa" };

  it("keeps the journey's flight as a diorama last drew it while the feed has lost it", () => {
    const held = heldDrawn(null, { airport: "clt", journey, drawn: a });
    expect(held).toEqual({ airport: "clt", entry: a });
    expect(heldDrawn(held, { airport: "clt", journey, drawn: null })).toBe(held);
  });

  it("keeps it through the airport's scene rebuilt while the flight is lost (a theme switch), so its card stays", () => {
    // The rebuilt scene draws nothing of the flight, still absent from the feed: what the airport held before goes on.
    const before = heldDrawn(null, { airport: "clt", journey, drawn: a });
    const rebuilt = heldDrawn(before, { airport: "clt", journey, drawn: null });
    expect(selectedOf({ entries: [b, c], picked: "aaaaaa", featured: c, journey, held: rebuilt?.entry ?? null })).toBe(a);
  });

  it("never carries one airport's drawing into another's diorama, to another journey's flight, or past the journey", () => {
    const held = heldDrawn(null, { airport: "atl", journey, drawn: a });
    expect(heldDrawn(held, { airport: "clt", journey, drawn: null })).toBeNull();
    expect(heldDrawn(held, { airport: "atl", journey: { hex: "bbbbbb" }, drawn: null })).toBeNull();
    expect(heldDrawn(held, { airport: "atl", journey: null, drawn: null })).toBeNull();
  });
});

describe("arrivedCard", () => {
  it("shows a flight that went quiet by a gate as parked there, standing still, whatever it last said", () => {
    expect(arrivedCard(card, { place: { kind: "gate", ref: "B12" }, quiet: true })).toEqual({ ...card, state: "parked", headline: "At gate B12", tag: "At gate B12", speed: "0 kt", gate: { kind: "gate", ref: "B12", left: false } });
  });

  it("names no gate when the map names none", () => {
    expect(arrivedCard(card, { place: null, quiet: true })).toMatchObject({ state: "parked", headline: "Parked", tag: "Parked", speed: "0 kt", gate: null });
  });
});

describe("lineMetres", () => {
  it("adds up each line's length along its points, a line of one point or none adding nothing", () => {
    // A degree of latitude is about 111.2 km on the map's sphere.
    expect(lineMetres([[0, 0], [0, 1], [0, 2]], [[0, 2], [0, 2.5]], [[0, 9]], [])).toBeCloseTo(2.5 * 111_195, -2);
  });
});

describe("landingLine", () => {
  const MI = 1609.344;
  const cruise = { destination: "CLT", runway: "18C", remainingM: 120 * MI, groundSpeedKt: 450, onGround: false };

  it("says where the flight is landing, the likely runway, about how long and how far along the line it has to go", () => {
    // 120 statute miles at 450 kt (about 518 mph) is about 14 minutes.
    expect(landingLine(cruise)).toBe("Landing CLT, likely runway 18C, about 14 min, 120 mi to go");
  });

  it("is nothing with no destination", () => {
    expect(landingLine({ ...cruise, destination: null })).toBeNull();
  });

  it("is nothing once the flight is on the ground", () => {
    expect(landingLine({ ...cruise, onGround: true })).toBeNull();
  });

  it("leaves the runway out when none is known", () => {
    expect(landingLine({ ...cruise, runway: null })).toBe("Landing CLT, about 14 min, 120 mi to go");
  });

  it("leaves the time out with no ground speed, or one too slow to say anything", () => {
    expect(landingLine({ ...cruise, groundSpeedKt: null })).toBe("Landing CLT, likely runway 18C, 120 mi to go");
    expect(landingLine({ ...cruise, groundSpeedKt: 40 })).toBe("Landing CLT, likely runway 18C, 120 mi to go");
  });

  it("says landing soon near the field, with no figures", () => {
    expect(landingLine({ ...cruise, remainingM: 2 * MI, groundSpeedKt: 140 })).toBe("Landing soon at CLT, likely runway 18C");
    expect(landingLine({ ...cruise, remainingM: 0, runway: null })).toBe("Landing soon at CLT");
  });

  it("gives hours and minutes, to the nearest 5 minutes, for an hour or more", () => {
    // 1,000 statute miles at 450 kt is 1 h 56 min: about 1 hr 55 min.
    expect(landingLine({ ...cruise, remainingM: 1000 * MI })).toBe("Landing CLT, likely runway 18C, about 1 hr 55 min, 1,000 mi to go");
    // 1,036 statute miles at 450 kt is two hours to the minute.
    expect(landingLine({ ...cruise, remainingM: 1036 * MI })).toBe("Landing CLT, likely runway 18C, about 2 hr, 1,036 mi to go");
  });

  it("never says less than a minute before the field", () => {
    expect(landingLine({ ...cruise, remainingM: 4 * MI, groundSpeedKt: 600 })).toBe("Landing CLT, likely runway 18C, about 1 min, 4 mi to go");
  });
});

describe("landing", () => {
  const MI = 1609.344;
  const cruise = { destination: "CLT", runway: "18C", remainingM: 120 * MI, groundSpeedKt: 450, onGround: false };
  const now = Date.UTC(2026, 8, 30, 18, 38, 0);

  it("is the Landing line and the arrival on the same estimate: its clock is the line's minutes on from now", () => {
    const l = landing({ ...cruise, nowMs: now })!;
    expect(l.line).toBe(landingLine(cruise));
    // About 14 min, and the clock 13.9 minutes on: the two never disagree by more than the line's rounding.
    const minutes = Number(/about (\d+) min/.exec(l.line)![1]);
    expect(Math.abs((l.arrivalMs! - now) / 60_000 - minutes)).toBeLessThanOrEqual(0.5);
  });

  it("agrees over an hour to the line's 5 minutes", () => {
    const l = landing({ ...cruise, remainingM: 1000 * MI, nowMs: now })!;
    expect(l.line).toMatch(/about 1 hr 55 min/);
    expect(Math.abs((l.arrivalMs! - now) / 60_000 - 115)).toBeLessThanOrEqual(2.5);
  });

  it("has no arrival where the line has no time, and is nothing where there is no line", () => {
    expect(landing({ ...cruise, groundSpeedKt: null, nowMs: now })).toEqual({ line: "Landing CLT, likely runway 18C, 120 mi to go", arrivalMs: null });
    expect(landing({ ...cruise, destination: null, nowMs: now })).toBeNull();
  });

  it("near the field still says when, with no figures on the line", () => {
    const l = landing({ ...cruise, remainingM: 2 * MI, groundSpeedKt: 140, nowMs: now })!;
    expect(l.line).toBe("Landing soon at CLT, likely runway 18C");
    expect(l.arrivalMs).toBeGreaterThan(now);
  });
});
