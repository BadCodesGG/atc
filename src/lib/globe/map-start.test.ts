import { afterEach, describe, expect, it, vi } from "vitest";
import { MapStart, openingHash } from "./map-start";

afterEach(() => {
  vi.useRealTimers();
});

describe("openingHash", () => {
  it("keeps a hash that names a view, and the map leads", () => {
    for (const hash of ["#map=7/33.6/-84.4", "#map=14.14/33.64068/-84.42675/30/50", "#map=7/33.6/-84.4/45", "#x=1&map=7/33.6/-84.4&y=2"]) expect(openingHash(hash)).toEqual({ hash, named: true });
  });

  it("drops a #map= that names none, and the map does not lead", () => {
    const bad = ["NaN/NaN/NaN", "7/NaN/-84", "7/33.6/-84.4/NaN", "7/33.6/-84.4/30/NaN", "7/33.6/-84.4/30/90", "7/33.6/-84.4//", "7/33.6", "7", "", "7/33.6/-84.4/30/50/1", "Infinity/0/0", "a/b/c"];
    for (const view of bad) expect(openingHash(`#map=${view}`)).toEqual({ hash: "", named: false });
  });

  it("keeps the hash's other parts when it drops one", () => {
    expect(openingHash("#map=NaN/NaN/NaN&x=1")).toEqual({ hash: "#x=1", named: false });
    expect(openingHash("#x=1&map=7/33.6&y=2")).toEqual({ hash: "#x=1&y=2", named: false });
  });

  it("leaves a hash with no #map= alone", () => {
    for (const hash of ["", "#", "#top", "#x=1&y=2", "#roadmap=NaN"]) expect(openingHash(hash)).toEqual({ hash, named: false });
  });

  it("still takes finite numbers past the globe's edges as a view: the map judges those", () => {
    for (const hash of ["#map=7/91/0", "#map=7/0/361", "#map=-1/0/0", "#map=99/0/0"]) expect(openingHash(hash)).toEqual({ hash, named: true });
  });
});

describe("MapStart", () => {
  it("runs what needs the map at once when it is there", () => {
    const start = new MapStart();
    start.settle();
    const act = vi.fn();
    start.whenSettled(act);
    expect(act).toHaveBeenCalledTimes(1);
  });

  it("makes the map due for what needs it, and runs that once it is there", async () => {
    const start = new MapStart();
    const act = vi.fn();
    start.whenSettled(act);
    await start.due;
    expect(act).not.toHaveBeenCalled();
    start.settle();
    start.settle();
    expect(act).toHaveBeenCalledTimes(1);
  });

  it("runs only the last thing asked for", () => {
    const start = new MapStart();
    const [first, last] = [vi.fn(), vi.fn()];
    start.whenSettled(first, 3000);
    start.whenSettled(last);
    expect(start.waiting).toBe(true);
    start.settle();
    expect(start.waiting).toBe(false);
    expect(first).not.toHaveBeenCalled();
    expect(last).toHaveBeenCalledTimes(1);
  });

  it("runs it without the map after the wait it was given, and not again", () => {
    vi.useFakeTimers();
    const start = new MapStart();
    const act = vi.fn();
    start.whenSettled(act, 3000);
    vi.advanceTimersByTime(2999);
    expect(act).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    start.settle();
    expect(act).toHaveBeenCalledTimes(1);
  });

  it("forgets what was asked for with the map it was asked of", () => {
    vi.useFakeTimers();
    const start = new MapStart();
    const act = vi.fn();
    start.whenSettled(act, 3000);
    start.unsettle();
    vi.advanceTimersByTime(3000);
    start.settle();
    start.unsettle();
    start.whenSettled(act);
    expect(act).not.toHaveBeenCalled();
  });
});
