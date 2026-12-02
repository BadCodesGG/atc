import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { overhead } from "@/lib/my-location";
import { type Aircraft, type LocationState, MyLocationButton, OverheadContent, overheadHeading } from "./my-location";

const FIX = { latitude: 33.6407, longitude: -84.4277, accuracyM: 30 };
const ON: LocationState = { kind: "on", fix: FIX };
const noop = () => {};

const plane = (id: string, dLat: number, extra: Partial<Aircraft> = {}): Aircraft =>
  ({
    id,
    callsign: id.toUpperCase(),
    typeCode: "B738",
    category: "A3",
    military: false,
    altitudeFt: 5000,
    onGround: false,
    latitude: FIX.latitude + dLat,
    longitude: FIX.longitude,
    ...extra,
  }) as Aircraft;

const render = (state: LocationState, aircraft: Aircraft[] = [], { radius = 10 as const, inView = true } = {}) => {
  const fix = state.kind === "on" ? state.fix : null;
  const list = fix ? overhead(fix, aircraft, radius) : [];
  return renderToStaticMarkup(<OverheadContent state={state} list={list} radius={radius} onRadius={noop} unit="mi" inView={inView} onRetry={noop} onBack={noop} onPick={noop} />);
};

describe("MyLocationButton", () => {
  it("is a 44px button named My location, pressed while on", () => {
    const off = renderToStaticMarkup(<MyLocationButton state={{ kind: "off" }} hidden={false} onTap={noop} />);
    expect(off).toContain('aria-label="My location"');
    expect(off).toContain("size-[44px]");
    expect(off).toContain('aria-pressed="false"');
    expect(renderToStaticMarkup(<MyLocationButton state={ON} hidden={false} onTap={noop} />)).toContain('aria-pressed="true"');
  });
});

describe("Overhead states", () => {
  it("asking says it waits for the browser", () => {
    expect(overheadHeading({ kind: "asking" }, 0, 10, "mi").sub).toBe("Asking for your location");
    expect(render({ kind: "asking" })).toContain("never saved");
  });
  it("denied says how to allow it, with a way to try again", () => {
    const html = render({ kind: "denied" });
    expect(html).toContain("data-location-denied");
    expect(html).toContain("allow location for this site");
    expect(html).toContain("Try again");
  });
  it("unavailable and timed out say which", () => {
    expect(render({ kind: "failed", timedOut: true })).toContain("did not find your location in time");
    expect(render({ kind: "failed", timedOut: false })).toContain("could not find your location");
    expect(overheadHeading({ kind: "failed", timedOut: true }, 0, 10, "mi").sub).toBe("Your location took too long");
  });
  it("a rough fix says so; a good one does not", () => {
    expect(render({ kind: "on", fix: { ...FIX, accuracyM: 2500 } })).toContain("data-rough-fix");
    expect(render(ON)).not.toContain("data-rough-fix");
  });
  it("nothing overhead has its empty state", () => {
    const html = render(ON, [plane("far", 3)]);
    expect(html).toContain("data-overhead-empty");
    expect(html).toContain("Nothing overhead within 10 mi");
  });
  it("lost: with the dot out of view, a button brings it back", () => {
    expect(render(ON, [], { inView: false })).toContain("Back to my location");
    expect(render(ON, [], { inView: true })).not.toContain("Back to my location");
  });
});

describe("the Overhead list", () => {
  it("lists nearest first with distance, compass point, height and plain type, and the radius chosen", () => {
    const html = render(ON, [plane("b", 0.1, { altitudeFt: 12000 }), plane("a", 0.02)]);
    expect(html.indexOf('data-row="a"')).toBeLessThan(html.indexOf('data-row="b"'));
    expect(html).toContain("1.4 mi N");
    expect(html).toContain("5,000 ft");
    expect(html).toContain("Boeing 737");
    expect(html).toContain('aria-checked="true" data-radius="10"');
    expect(overheadHeading(ON, 2, 10, "mi").sub).toBe("2 within 10 mi");
  });
  it("marks helicopters and military", () => {
    const html = render(ON, [plane("h", 0.01, { typeCode: "EC35", category: "A7" }), plane("m", 0.02, { military: true })]);
    expect(html).toContain("Helicopter");
    expect(html).toContain("Military");
  });
});
