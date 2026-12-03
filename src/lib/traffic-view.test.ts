import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { AirportMap } from "./airport-map";
import { AIRPORTS, DEFAULT_AIRPORT } from "./airports";
import { KNOTS, toGeo } from "./geo";
import { routeFits } from "./route-fit";
import { GROUND_DEAD_RECKON_MAX, Tracker } from "./tracker";
import { parseTraffic } from "./traffic";
import { fixtureTime, TrafficView } from "./traffic-view";

const map = JSON.parse(readFileSync(path.join(import.meta.dirname, "../data/airports/atl.json"), "utf8")) as AirportMap;
const raw = JSON.parse(readFileSync(path.join(import.meta.dirname, "__fixtures__/adsblol_atl.json"), "utf8"));

function fixtureFrame() {
  const snapshot = parseTraffic(raw, DEFAULT_AIRPORT);
  const tracker = new Tracker();
  tracker.add(snapshot);
  const view = new TrafficView(map, DEFAULT_AIRPORT);
  return { snapshot, frame: view.frame(tracker.at(fixtureTime(snapshot))) };
}

describe("fixtureTime", () => {
  it("shows every aircraft in the snapshot, fully faded in", () => {
    const { snapshot, frame } = fixtureFrame();
    expect(frame.entries).toHaveLength(snapshot.aircraft.length);
    expect(frame.entries.every((e) => e.aircraft.fade === 1)).toBe(true);
  });
});

describe("TrafficView on the ATL fixture", () => {
  it("counts the snapshot the same way every time", () => {
    const a = fixtureFrame().frame.counts;
    const b = fixtureFrame().frame.counts;
    expect(a).toEqual(b);
    expect(a).toEqual({ tracked: 29, onGround: 18, moving: 23 });
  });

  it("opens on the A321 crossing the 9R threshold, landing", () => {
    const { frame } = fixtureFrame();
    expect(frame.featured?.card).toMatchObject({
      callsign: "DAL3104",
      aircraft: "Airbus A321",
      airline: "Delta",
      state: "arriving",
      headline: "Landing, runway 9R",
      tag: "Landing · 150 kt",
      speed: "150 kt",
      heading: "090°",
    });
  });

  it("dead-reckons a ground aircraft along its reported heading and colours it taxiing", () => {
    const { frame, snapshot } = fixtureFrame();
    const e = frame.entries.find((x) => x.aircraft.callsign === "DAL2825")!;
    const reported = snapshot.aircraft.find((x) => x.callsign === "DAL2825")!;
    // 14.2 kt due west for the 1.358 s fix age plus the 2 s past the snapshot.
    expect(e.scene.x).toBeCloseTo(reported.x - 14.2 * (1852 / 3600) * 3.358, 1);
    expect(e.scene.y).toBeCloseTo(reported.y, 1);
    expect(e.scene).toMatchObject({ state: "taxiing", headingDeg: 270 });
  });

  it("gives the landing aircraft's height above the field, never below it, in ft AGL", () => {
    // DAL3104 reports 870 ft barometric over a 1026 ft field: below the field, so it reads 0.
    const { frame } = fixtureFrame();
    expect(frame.featured?.card.altitude).toBe("0 ft AGL");
  });

  it("gives an aircraft in the air its height above the field, to the nearest 10 ft", () => {
    const { frame } = fixtureFrame();
    // 1550 ft reported, field 1026 ft, 832 ft/min descent over 2.955 s: 483 ft.
    expect(frame.entries.find((x) => x.aircraft.callsign === "RPA4349")!.card.altitude).toBe("480 ft AGL");
  });

  it("says Ground for an aircraft on the ground", () => {
    const { frame } = fixtureFrame();
    expect(frame.entries.find((x) => x.aircraft.callsign === "DAL2825")!.card.altitude).toBe("Ground");
  });

  it("keeps every ground aircraft within a few seconds' taxi of its last fix", () => {
    const { frame, snapshot } = fixtureFrame();
    for (const e of frame.entries.filter((x) => x.aircraft.onGround)) {
      const fix = snapshot.aircraft.find((a) => a.id === e.aircraft.id)!;
      // EDV5051's fix was 42 s old at 18.5 kt: carried on for all of it, it sat 417 m away. It is carried
      // on for no more than the ground dead reckoning limit (enough to cross a missed read): 114 m.
      expect(Math.hypot(e.scene.x - fix.x, e.scene.y - fix.y)).toBeLessThanOrEqual((fix.groundSpeedKt ?? 0) * KNOTS * GROUND_DEAD_RECKON_MAX + 1e-6);
    }
  });

  it("puts an aircraft in the air at its height above the field, in metres", () => {
    const { frame } = fixtureFrame();
    const e = frame.entries.find((x) => x.aircraft.callsign === "RPA4349")!;
    // 1550 ft reported, field 1026 ft, 832 ft/min descent over the 2.955 s of extrapolation.
    expect(e.scene.heightM).toBeCloseTo((1550 - 832 * (2.955 / 60) - 1026) * 0.3048, 0);
  });
});

describe("TrafficView with a ground aircraft that never sent a heading", () => {
  it("lines it up with the taxiway under it and draws it without a trail", () => {
    const view = new TrafficView(map, DEFAULT_AIRPORT);
    const taxiway = map.taxiways.find((t) => t.line.length >= 2 && Math.hypot(t.line[1][0] - t.line[0][0], t.line[1][1] - t.line[0][1]) > 100)!;
    const [[ax, ay], [bx, by]] = taxiway.line;
    const bearing = ((Math.atan2(bx - ax, by - ay) * 180) / Math.PI + 360) % 360;
    const [x, y] = [(ax + bx) / 2, (ay + by) / 2];
    const { entries } = view.frame([
      { id: "a", x, y, altitudeFt: 0, headingDeg: 0, headingKnown: false, groundSpeedKt: 12, onGround: true, verticalRateFpm: null, callsign: null, typeCode: null, military: false, category: null, fade: 1 },
    ]);
    expect(entries[0].scene.headingDeg).toBeCloseTo(bearing, 0);
    expect(entries[0].scene.speedMps).toBe(0);
    expect(entries[0].card.heading).toBe("—");
  });
});

describe("TrafficView with a ground vehicle", () => {
  it("cards it on the ground even when the feed says it is airborne, and never features it", () => {
    const frame = new TrafficView(map, DEFAULT_AIRPORT).frame([
      { id: "v", x: 0, y: 0, altitudeFt: 1100, headingDeg: 0, headingKnown: true, groundSpeedKt: 20, onGround: false, verticalRateFpm: null, callsign: "OPS1", typeCode: "SERV", military: false, category: "C2", fade: 1 },
    ]);
    expect(frame.entries[0].card).toMatchObject({ altitude: "Ground", state: "taxiing" });
    expect(frame.entries[0].scene.heightM).toBe(0);
    expect(frame.featured).toBeNull();
  });
});

describe("TrafficView keeps ground aircraft on the pavement", () => {
  /** One 20 m taxiway running north, and nothing else. */
  const plan = {
    ...map,
    runways: [],
    aprons: [],
    gates: [],
    stands: [],
    taxiways: [{ ref: "A", width: 20, kind: "taxiway" as const, line: [[0, 0], [0, 2000]] as [number, number][] }],
  };
  const at = (x: number, y: number, onGround: boolean) =>
    new TrafficView(plan, DEFAULT_AIRPORT).frame([
      { id: "a", x, y, altitudeFt: onGround ? 0 : 3000, headingDeg: 0, headingKnown: true, groundSpeedKt: 15, onGround, verticalRateFpm: null, callsign: null, typeCode: null, military: false, category: null, fade: 1 },
    ]).entries[0];

  it("moves a ground aircraft beside the taxiway onto its edge", () => {
    const e = at(60, 1000, true);
    expect(e.scene.x).toBeCloseTo(10);
    expect(e.scene.y).toBeCloseTo(1000);
  });

  it("eases across when the nearest pavement changes, instead of jumping between taxiways", () => {
    // Two taxiways 100 m apart; an aircraft between them, closer to the west one, then to the east one.
    const two = { ...plan, taxiways: [...plan.taxiways, { ref: "B", width: 20, kind: "taxiway" as const, line: [[100, 0], [100, 2000]] as [number, number][] }] };
    const view = new TrafficView(two, DEFAULT_AIRPORT);
    const xAt = (x: number) =>
      view.frame([{ id: "a", x, y: 1000, altitudeFt: 0, headingDeg: 0, headingKnown: true, groundSpeedKt: 15, onGround: true, verticalRateFpm: null, callsign: null, typeCode: null, military: false, category: null, fade: 1 }])
        .entries[0].scene.x;
    expect(xAt(49)).toBeCloseTo(10);
    // The east taxiway's edge is 80 m away from the west one's: no frame covers that in one go.
    expect(xAt(51) - 10).toBeLessThan(20);
    let x = 0;
    for (let i = 0; i < 120; i++) x = xAt(51);
    expect(x).toBeCloseTo(90, 1);
  });

  it("leaves one on the taxiway, one in the air, and one far from any mapped pavement alone", () => {
    expect(at(5, 1000, true).scene).toMatchObject({ x: 5, y: 1000 });
    expect(at(60, 1000, false).scene).toMatchObject({ x: 60, y: 1000 });
    expect(at(3000, 1000, true).scene).toMatchObject({ x: 3000, y: 1000 });
  });
});

describe("TrafficView route, direction and gate", () => {
  const e15 = map.gates.find((g) => g.ref === "E15")!;
  const at = (x: number, y: number, speed: number, callsign = "DAL1") =>
    ({ id: "a", x, y, altitudeFt: 0, headingDeg: 0, headingKnown: true, groundSpeedKt: speed, onGround: true, verticalRateFpm: null, callsign, typeCode: null, military: false, category: null, fade: 1 }) as const;
  const end = (code: string) => ({ code, city: code, country: "US" });

  it("shows the gate a parked aircraft is at, and the one a departure left once it moves", () => {
    const view = new TrafficView(map, DEFAULT_AIRPORT);
    view.addRoutes({ DAL1: { origin: end("ATL"), destination: end("PHX") } });
    const parked = view.frame([at(e15.x, e15.y, 0)]).entries[0].card;
    expect(parked.gate).toEqual({ kind: "gate", ref: "E15", left: false });
    expect(parked.direction).toBe("outbound");
    const moving = view.frame([at(e15.x + 400, e15.y, 12)]).entries[0].card;
    expect(moving.gate).toEqual({ kind: "gate", ref: "E15", left: true });
  });

  it("does not say an arrival left a gate it only paused beside on the way in", () => {
    const view = new TrafficView(map, DEFAULT_AIRPORT);
    view.addRoutes({ DAL1: { origin: end("PHX"), destination: end("ATL") } });
    view.frame([at(e15.x, e15.y, 0)]);
    const moving = view.frame([at(e15.x + 400, e15.y, 12)]).entries[0].card;
    expect(moving.direction).toBe("inbound");
    expect(moving.gate).toBeNull();
  });

  it("without a route, says a flight left a gate only if it was parked there when first seen", () => {
    const parkedFirst = new TrafficView(map, DEFAULT_AIRPORT);
    parkedFirst.frame([at(e15.x, e15.y, 0, "N1")]);
    expect(parkedFirst.frame([at(e15.x + 400, e15.y, 12, "N1")]).entries[0].card.gate).toEqual({ kind: "gate", ref: "E15", left: true });

    const taxiedIn = new TrafficView(map, DEFAULT_AIRPORT);
    taxiedIn.frame([at(e15.x + 400, e15.y, 12, "N1")]);
    taxiedIn.frame([at(e15.x, e15.y, 0, "N1")]);
    expect(taxiedIn.frame([at(e15.x + 400, e15.y, 12, "N1")]).entries[0].card.gate).toBeNull();
  });

  it("keeps a route it was sent once, and knows nothing of a callsign it was never sent", () => {
    const view = new TrafficView(map, DEFAULT_AIRPORT);
    view.addRoutes({ DAL1: { origin: end("ATL"), destination: end("PHX") } });
    view.addRoutes(undefined);
    expect(view.frame([at(0, 0, 12)]).entries[0].card.route?.destination.code).toBe("PHX");
    expect(view.frame([at(0, 0, 12, "DAL2")]).entries[0].card.route).toBeNull();
  });
});

describe("TrafficView keeps only a route that fits what the aircraft is doing here (plan item 12)", () => {
  // In the air 8 km out on the 9R side, at 2,500 ft: arriving heading in and descending, departing heading out and climbing.
  const air = (callsign: string, kind: "in" | "out") =>
    ({ id: callsign.toLowerCase(), x: -8000, y: 0, altitudeFt: 3500, headingDeg: kind === "in" ? 90 : 270, headingKnown: true, groundSpeedKt: 170, onGround: false, verticalRateFpm: kind === "in" ? -800 : 1800, callsign, typeCode: "A321", military: false, category: null, fade: 1 }) as const;
  const end = (code: string) => ({ code, city: code, country: "US" });
  const e15 = map.gates.find((g) => g.ref === "E15")!;

  it("reads the aircraft it judges as arriving and departing", () => {
    const view = new TrafficView(map, DEFAULT_AIRPORT);
    const [inbound, outbound] = view.frame([air("DAL10", "in"), air("DAL20", "out")]).entries;
    expect(inbound.situation.state).toBe("arriving");
    expect(outbound.situation.state).toBe("departing");
  });

  it("drops an arriving flight's next leg out of this airport, and says it is inbound", () => {
    const view = new TrafficView(map, DEFAULT_AIRPORT);
    view.addRoutes({ DAL10: { origin: end("ATL"), destination: end("LAX") } });
    const e = view.frame([air("DAL10", "in")]).entries[0];
    expect(e.card.route).toBeNull();
    expect(e.card.direction).toBe("inbound");
    expect(e.ends).toEqual({ route: null, direction: "inbound" });
  });

  it("drops a departing flight's leg that ends here (the one it flew in on)", () => {
    const view = new TrafficView(map, DEFAULT_AIRPORT);
    view.addRoutes({ DAL20: { origin: end("MEM"), destination: end("ATL") } });
    const e = view.frame([air("DAL20", "out")]).entries[0];
    expect(e.card.route).toBeNull();
    expect(e.card.direction).toBe("outbound");
  });

  it("drops a leg with neither end here for an aircraft arriving or departing here", () => {
    const view = new TrafficView(map, DEFAULT_AIRPORT);
    view.addRoutes({ DAL10: { origin: end("JAX"), destination: end("MSP") } });
    expect(view.frame([air("DAL10", "in")]).entries[0].card.route).toBeNull();
  });

  it("keeps the leg that fits: into here while arriving, out of here while departing, by IATA or ICAO code", () => {
    const view = new TrafficView(map, DEFAULT_AIRPORT);
    view.addRoutes({ DAL10: { origin: end("LAX"), destination: end("KATL") }, DAL20: { origin: end("ATL"), destination: end("MEM") } });
    const [inbound, outbound] = view.frame([air("DAL10", "in"), air("DAL20", "out")]).entries;
    expect(inbound.card.route?.origin.code).toBe("LAX");
    expect(outbound.card.route?.destination.code).toBe("MEM");
  });

  it("keeps an arrival's route on downwind: level, heading away, a few thousand feet up (the map's rule, which leaves that unjudged)", () => {
    const view = new TrafficView(map, DEFAULT_AIRPORT);
    view.addRoutes({ DAL30: { origin: end("LAX"), destination: end("ATL") } });
    const downwind = { ...air("DAL30", "in"), x: 6000, y: 5000, altitudeFt: 4000, verticalRateFpm: 0 };
    const e = view.frame([downwind]).entries[0];
    expect(e.card.route?.origin.code).toBe("LAX");
    expect(e.card.direction).toBe("inbound");
  });

  it("agrees with the World map's judgement of the same flight (routeFits)", () => {
    const view = new TrafficView(map, DEFAULT_AIRPORT);
    const legs = { DAL10: { origin: end("ATL"), destination: end("LAX") }, DAL20: { origin: end("ATL"), destination: end("MEM") } };
    view.addRoutes(legs);
    for (const e of view.frame([air("DAL10", "in"), air("DAL20", "out")]).entries) {
      const [latitude, longitude] = toGeo(DEFAULT_AIRPORT, e.aircraft.x, e.aircraft.y);
      const a = { latitude, longitude, altitudeFt: e.aircraft.altitudeFt, onGround: e.aircraft.onGround, verticalRateFpm: e.aircraft.verticalRateFpm, headingDeg: e.aircraft.headingDeg };
      expect(e.card.route, e.aircraft.callsign!).toBe(routeFits(legs[e.aircraft.callsign as keyof typeof legs], a, AIRPORTS) ? legs[e.aircraft.callsign as keyof typeof legs] : null);
    }
  });

  it("keeps the route it was sent and judges it again as the aircraft changes (a route held per airport)", () => {
    const view = new TrafficView(map, DEFAULT_AIRPORT);
    view.addRoutes({ DAL10: { origin: end("ATL"), destination: end("LAX") } });
    expect(view.frame([air("DAL10", "in")]).entries[0].card.route).toBeNull();
    // Parked at a gate the page cannot tell its legs apart by what it does: the route is not judged there.
    const parked = { ...air("DAL10", "in"), x: e15.x, y: e15.y, altitudeFt: 0, onGround: true, groundSpeedKt: 0, verticalRateFpm: null };
    expect(view.frame([parked]).entries[0].card.route?.destination.code).toBe("LAX");
  });

  it("drops a just-landed arrival's next leg out of here while it taxis in, and says it is inbound; parked at a gate, the leg shows", () => {
    const view = new TrafficView(map, DEFAULT_AIRPORT);
    view.addRoutes({ DAL10: { origin: end("ATL"), destination: end("LAX") } });
    expect(view.frame([air("DAL10", "in")]).entries[0].situation.state).toBe("arriving");
    const taxiing = { ...air("DAL10", "in"), x: e15.x + 400, y: e15.y, altitudeFt: 0, onGround: true, groundSpeedKt: 12, verticalRateFpm: null };
    const rolling = view.frame([taxiing]).entries[0];
    expect(rolling.situation.state).toBe("taxiing");
    expect(rolling.card.route).toBeNull();
    expect(rolling.card.direction).toBe("inbound");
    expect(rolling.ends).toEqual({ route: null, direction: "inbound" });
    const parked = view.frame([{ ...taxiing, x: e15.x, y: e15.y, groundSpeedKt: 0 }]).entries[0];
    expect(parked.situation.state).toBe("parked");
    expect(parked.card.route?.destination.code).toBe("LAX");
    expect(parked.card.direction).toBe("outbound");
  });

  it("keeps a landed arrival's leg into here while it taxis in", () => {
    const view = new TrafficView(map, DEFAULT_AIRPORT);
    view.addRoutes({ DAL10: { origin: end("LAX"), destination: end("ATL") } });
    view.frame([air("DAL10", "in")]);
    const taxiing = { ...air("DAL10", "in"), x: e15.x + 400, y: e15.y, altitudeFt: 0, onGround: true, groundSpeedKt: 12, verticalRateFpm: null };
    const e = view.frame([taxiing]).entries[0];
    expect(e.card.route?.origin.code).toBe("LAX");
    expect(e.card.direction).toBe("inbound");
  });
});

describe("TrafficView tail number and vertical rate", () => {
  const air = (verticalRateFpm: number | null, extra: { onGround?: boolean; registration?: string | null } = {}) =>
    new TrafficView(map, DEFAULT_AIRPORT).frame([
      { id: "a", x: 0, y: 5000, altitudeFt: 4000, headingDeg: 90, headingKnown: true, groundSpeedKt: 220, onGround: false, verticalRateFpm, callsign: "DAL1", typeCode: "A321", military: false, category: "A3", fade: 1, ...extra },
    ]).entries[0].card;

  it("gives the fixture's featured flight its tail number and its descent", () => {
    const { frame } = fixtureFrame();
    // DAL3104 is N301DV, reporting 640 ft/min down.
    expect(frame.featured?.card).toMatchObject({ registration: "N301DV", climb: { shown: "↓ 640 fpm", said: "Descending 640 fpm" } });
  });

  it("says a climb with an up arrow, to the nearest 10 ft/min with a thousands separator", () => {
    expect(air(1834).climb).toEqual({ shown: "↑ 1,830 fpm", said: "Climbing 1,830 fpm" });
    expect(air(-905).climb).toEqual({ shown: "↓ 910 fpm", said: "Descending 910 fpm" });
  });

  it("calls an aircraft in the air under 250 ft/min either way level", () => {
    for (const fpm of [240, -120, 0]) expect(air(fpm).climb).toEqual({ shown: "Level", said: "Level" });
  });

  it("gives no vertical rate on the ground, or when the feed sends none", () => {
    expect(air(1200, { onGround: true }).climb).toBeNull();
    expect(air(null).climb).toBeNull();
  });

  it("gives no tail number when the feed carries none", () => {
    expect(air(0, { registration: null }).registration).toBeNull();
    expect(air(0).registration).toBeNull();
    expect(air(0, { registration: "N123DN" }).registration).toBe("N123DN");
  });
});
