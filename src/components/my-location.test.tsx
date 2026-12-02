import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AIRPORTS } from "@/lib/airports";
import { MILE_M, nearestAirport, nearestKnown, overhead, type RadiusMi } from "@/lib/my-location";
import { type Aircraft, kindOf, type LocationState, MyLocationButton, OverheadContent, overheadHeading, overheadNote, type OverheadProps } from "./my-location";

/** Just north of ATL. */
const FIX = { latitude: 33.7, longitude: -84.4277, accuracyM: 30 };
const NOW = 1_000_000;
const ON: LocationState = { kind: "on", fix: FIX, at: NOW, lost: false };
const noop = () => {};

const plane = (id: string, dLat: number, extra: Partial<Aircraft> = {}): Aircraft =>
  ({
    id,
    callsign: id.toUpperCase(),
    typeCode: "A320",
    category: "A3",
    military: false,
    altitudeFt: 5000,
    onGround: false,
    shown: true,
    latitude: FIX.latitude + dLat,
    longitude: FIX.longitude,
    ...extra,
  }) as Aircraft;

const props = (state: LocationState, aircraft: Aircraft[] = [], radius: RadiusMi = 10): OverheadProps => {
  const fix = state.kind === "on" ? state.fix : null;
  const all = fix ? overhead(fix, aircraft, radius) : [];
  const list = all.filter((o) => o.item.shown);
  return {
    state,
    list,
    nearest: fix && !list.length ? nearestKnown(fix, aircraft.filter((a) => a.shown)) : null,
    hidden: all.length - list.length,
    airport: fix ? nearestAirport(fix, AIRPORTS, radius) : null,
    radius,
    delayS: 12,
    inView: true,
    onRecenter: noop,
    now: NOW,
    onRadius: noop,
    onRetry: noop,
    onSearch: noop,
    onShowAll: noop,
    onAirport: noop,
    onPick: noop,
    onClose: noop,
  };
};
const render = (state: LocationState, aircraft: Aircraft[] = [], radius: RadiusMi = 10) => renderToStaticMarkup(<OverheadContent {...props(state, aircraft, radius)} />);

describe("MyLocationButton", () => {
  it("is a 44px button named My location, pressed while on", () => {
    const off = renderToStaticMarkup(<MyLocationButton state={{ kind: "off" }} hidden={false} height="tucked" onTap={noop} />);
    expect(off).toContain('aria-label="My location"');
    expect(off).toContain("size-[44px]");
    expect(off).toContain('aria-pressed="false"');
    expect(renderToStaticMarkup(<MyLocationButton state={ON} hidden={false} height="half" onTap={noop} />)).toContain('aria-pressed="true"');
  });
});

describe("Overhead states", () => {
  it("asking says it waits for the browser and never keeps the position", () => {
    expect(overheadHeading({ kind: "asking" }, 0, 10, NOW).sub).toBe("Asking for your location");
    expect(render({ kind: "asking" })).toContain("never saves or shares");
  });
  it("denied says how to allow it, and offers search instead", () => {
    expect(overheadHeading({ kind: "denied" }, 0, 10, NOW)).toEqual({ title: "Location is off", sub: "This site may not read it" });
    const html = render({ kind: "denied" });
    expect(html).toContain("tap or click the icon at the left of the address bar (often a lock) and turn on Location for this site");
    expect(html).toContain("site settings");
    expect(html).toContain("Search instead");
  });
  it("unavailable and timed out say which, with Try again and Search, and the map not moved", () => {
    expect(overheadHeading({ kind: "failed", timedOut: true }, 0, 10, NOW).sub).toBe("Your device did not answer in time");
    expect(overheadHeading({ kind: "failed", timedOut: false }, 0, 10, NOW).sub).toBe("Your device could not find it");
    const html = render({ kind: "failed", timedOut: true });
    expect(html).toContain("The map has not moved");
    expect(html).toContain("Try again");
    expect(html).toContain(">Search<");
  });
  it("a rough fix says so, marks distances approximate, and warns when it is wider than the circle", () => {
    const rough: LocationState = { ...ON, fix: { ...FIX, accuracyM: 9000 } };
    expect(overheadHeading(rough, 1, 10, NOW).sub).toBe("Rough location, within about 6 miles");
    expect(render(rough, [plane("a", 0.02)])).toContain("about 1.4 mi N");
    expect(render(rough, [plane("a", 0.02)])).not.toContain("data-rough-wide");
    expect(render(rough, [plane("a", 0.02)], 5)).toContain("data-rough-wide");
    expect(overheadNote(rough, 1, 12)).toContain("Distances are approximate");
    expect(render(ON, [plane("a", 0.02)])).not.toContain("about ");
  });
  it("nothing overhead says so, names the nearest known aircraft, and offers the next wider circle", () => {
    expect(overheadHeading(ON, 0, 10, NOW).sub).toBe("Nothing within 10 miles");
    const html = render(ON, [plane("far", 0.25)]);
    expect(html).toContain("data-overhead-empty");
    expect(html).toContain("Nearest known, Airliner");
    expect(html).toContain("17 mi N");
    expect(html).toContain("Widen to 25 miles");
    expect(render(ON, [], 50)).not.toContain("Widen");
  });
  it("with the dot out of view, a button brings the map back over it", () => {
    expect(renderToStaticMarkup(<OverheadContent {...props(ON)} inView={false} />)).toContain("Back to my location");
    expect(render(ON)).not.toContain("Back to my location");
    expect(overheadHeading({ ...ON, fix: { ...FIX, accuracyM: 1500 } }, 0, 10, NOW).sub).toBe("Rough location, within about 1 mile");
  });
  it("lost signal keeps the last fix and says how old it is", () => {
    const lost: LocationState = { ...ON, lost: true };
    expect(overheadHeading(lost, 2, 10, NOW + 150_000).sub).toBe("Location from 2 min ago");
    expect(overheadNote(lost, 2, 12)).toBe("Signal lost. The list still updates around your last position.");
  });
});

describe("the Overhead list", () => {
  it("lists the airborne nearest first, with distance, compass point, height and group with plain type", () => {
    const html = render(ON, [plane("b", 0.1, { altitudeFt: 12000 }), plane("a", 0.02), plane("parked", 0.01, { onGround: true, altitudeFt: 0 })]);
    expect(html.indexOf('data-row="a"')).toBeLessThan(html.indexOf('data-row="b"'));
    expect(html).not.toContain('data-row="parked"');
    expect(html).toContain("1.4 mi N");
    expect(html).toContain("5,000 ft");
    expect(html).toContain("Airliner, Airbus A320");
    expect(overheadHeading(ON, 2, 10, NOW).sub).toBe("2 in the air, nearest first");
    expect(overheadNote(ON, 2, 12)).toBe("Distances are where the map shows each aircraft, 12 seconds behind now. Only aircraft broadcasting a position show.");
  });
  it("marks helicopters, military, and an unknown type as Aircraft", () => {
    expect(kindOf({ typeCode: "B407", category: null, military: false, callsign: "N407MH" })).toMatch(/^Helicopter, /);
    expect(kindOf({ typeCode: null, category: "A7", military: false, callsign: null })).toBe("Helicopter");
    expect(kindOf({ typeCode: "C17", category: null, military: true, callsign: "RCH284" })).toMatch(/^Military/);
    expect(kindOf({ typeCode: null, category: null, military: false, callsign: "A1B2C3" })).toBe("Aircraft");
  });
  it("says how many the filters hide, with Show all", () => {
    const html = render(ON, [plane("a", 0.02), plane("b", 0.03, { shown: false })]);
    expect(html).toContain("Filters hide 1 aircraft");
    expect(html).toContain("Show all");
    expect(html).not.toContain('data-row="b"');
  });
  it("offers the airport nearest the reader within the circle", () => {
    const html = render(ON, [plane("a", 0.02)]);
    expect(html).toContain("Open ATL, 4.4 mi S");
    expect(MILE_M).toBeGreaterThan(1600);
  });
});
