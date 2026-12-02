import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AirportMap } from "./airport-map";
import { DEFAULT_AIRPORT } from "./airports";
import * as names from "./flight-names";
import { PathPulse } from "./path-pulse";
import { Pavement } from "./pavement";
import { PathPredictor } from "./predicted-path";
import { Tracker } from "./tracker";
import { parseTraffic } from "./traffic";
import { fixtureTime, TrafficView } from "./traffic-view";

/** What a frame works out again for aircraft that have not changed since the last: nothing. */

const map = JSON.parse(readFileSync(path.join(import.meta.dirname, "../data/airports/atl.json"), "utf8")) as AirportMap;
const raw = JSON.parse(readFileSync(path.join(import.meta.dirname, "__fixtures__/adsblol_atl.json"), "utf8"));
const routes = JSON.parse(readFileSync(path.join(import.meta.dirname, "__fixtures__/routes_atl.json"), "utf8"));
const snapshot = parseTraffic(raw, DEFAULT_AIRPORT);

/** A list that counts the times it is gone through. */
function counted<T extends object>(list: T[], count: { n: number }): T[] {
  return new Proxy(list, {
    get(target, key, receiver) {
      if (key === Symbol.iterator) count.n++;
      return Reflect.get(target, key, receiver);
    },
  });
}

function setUp() {
  const gates = { n: 0 };
  const tracker = new Tracker();
  tracker.add(snapshot);
  const view = new TrafficView({ ...map, gates: counted(map.gates, gates) }, DEFAULT_AIRPORT);
  view.addRoutes(routes);
  const time = fixtureTime(snapshot);
  // New objects each frame, as the tracker gives them live.
  const frame = () => view.frame(tracker.at(time).map((a) => ({ ...a })));
  // The pavement snap has eased in.
  for (let i = 0; i < 400; i++) frame();
  return { gates, view, tracker, time, frame };
}

afterEach(() => vi.restoreAllMocks());

describe("a frame of unchanged aircraft", () => {
  it("looks for no gate and no pavement, and answers as the frame before did", () => {
    const { gates, frame } = setUp();
    const before = frame();
    const nearest = vi.spyOn(Pavement.prototype, "nearest");
    gates.n = 0;
    const after = frame();
    expect({ gates: gates.n, pavement: nearest.mock.calls.length }).toEqual({ gates: 0, pavement: 0 });
    expect(after.entries.map((e) => [e.situation, e.scene, e.card])).toEqual(before.entries.map((e) => [e.situation, e.scene, e.card]));
    expect(after.counts).toEqual(before.counts);
  });

  it("a ghosted aircraft's fade is not carried into the next frame", () => {
    const { frame } = setUp();
    frame().entries[0].scene.ghost = 1;
    expect(frame().entries[0].scene.ghost).toBeUndefined();
  });

  it("writes no card again, nor any for the paths", () => {
    const { frame, time } = setUp();
    const pulse = new PathPulse(map, { since: time, format: String });
    // What a card is named by: aircraftNames, whose call to airlineName stays inside its module, out of a spy's reach.
    const airline = vi.spyOn(names, "aircraftNames");
    pulse.update(frame().entries, time);
    expect(airline).not.toHaveBeenCalled();
    frame().entries.forEach((e) => e.card);
    const written = airline.mock.calls.length;
    expect(written).toBeGreaterThan(0);
    frame().entries.forEach((e) => e.card);
    expect(airline.mock.calls.length).toBe(written);
  });

  it("plans no path again, however long they stand", () => {
    const { frame, time } = setUp();
    const predict = vi.spyOn(PathPredictor.prototype, "predict");
    const pulse = new PathPulse(map, { since: time, format: String });
    pulse.update(frame().entries, time);
    pulse.update(frame().entries, time + 1);
    predict.mockClear();
    for (let s = 2; s < 60; s++) pulse.update(frame().entries, time + s);
    expect(predict.mock.calls.filter(([a]) => a.headingKnown).length).toBe(0);
  });
});

describe("a frame of aircraft that changed", () => {
  it("reads each changed aircraft afresh", () => {
    const { view, tracker, time, frame } = setUp();
    frame();
    const list = tracker.at(time);
    const at = list.findIndex((a) => a.onGround);
    const fast = view.frame(list.map((a, i) => (i === at ? { ...a, groundSpeedKt: 55, callsign: "NEW1" } : { ...a })));
    expect(fast.entries[at].card.callsign).toBe("NEW1");
    expect(fast.entries[at].card.speed).toBe("55 kt");
    expect(fast.entries[at].situation.moving).toBe(true);
  });

  it("plans a moved aircraft again", () => {
    const { frame, time } = setUp();
    const pulse = new PathPulse(map, { since: time, format: String });
    const { entries } = frame();
    pulse.update(entries, time);
    const predict = vi.spyOn(PathPredictor.prototype, "predict");
    pulse.update(entries.map((e) => ({ ...e, card: e.card, aircraft: { ...e.aircraft, x: e.aircraft.x + 1 } })), time + 11);
    expect(predict.mock.calls.length).toBe(entries.length);
  });
});
