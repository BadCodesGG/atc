import { describe, expect, it } from "vitest";
import { arrive, BASE, change, depthOf, escape, type Layers, layersOf, stamp, top } from "./layers";

const NEXT = { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: { tree: 1 } };
const ONE: Layers = { ...BASE, height: "half" };
const CARD: Layers = { ...BASE, card: true, height: "half" };
const ALL: Layers = { over: "search", card: true, height: "full" };

describe("the open layers", () => {
  it("are search or menu, the card and a raised height, the last opened on top", () => {
    expect(layersOf(BASE)).toEqual([]);
    expect(layersOf(ALL)).toEqual(["height", "card", "search"]);
    expect([top(ALL), top(CARD), top(ONE), top(BASE)]).toEqual(["search", "card", "height", null]);
  });
  it("have one history entry each", () => expect([BASE, ONE, CARD, ALL].map(depthOf)).toEqual([0, 1, 2, 3]));
});

describe("a change of the layers", () => {
  it("pushes an entry for each layer opened", () => {
    expect(change(BASE, ONE)).toEqual({ push: [1], back: 0 });
    expect(change(BASE, CARD)).toEqual({ push: [1, 2], back: 0 });
  });
  it("raises by one entry, to Half or to Full, and swaps Half for Full in place", () => {
    expect(change(BASE, { ...BASE, height: "full" })).toEqual({ push: [1], back: 0 });
    expect(change(ONE, { ...BASE, height: "full" })).toEqual({ push: [], back: 0 });
  });
  it("swaps the menu for search, and one card for another, in place", () => {
    expect(change({ ...BASE, over: "menu" }, { ...BASE, over: "search" })).toEqual({ push: [], back: 0 });
    expect(change(CARD, { ...CARD })).toEqual({ push: [], back: 0 });
  });
  it("closed by the page goes back over the entries it had, so none is left behind", () => {
    expect(change(ALL, CARD)).toEqual({ push: [], back: 1 });
    expect(change(CARD, BASE)).toEqual({ push: [], back: 2 });
  });
});

describe("Back", () => {
  it("closes the top layer, and only it: search, the card, then the height", () => {
    const a = arrive(ALL, 2);
    expect(a).toEqual({ ...ALL, over: null });
    const b = arrive(a, 1);
    expect(b).toEqual({ ...BASE, height: "full" });
    expect(arrive(b, 0)).toEqual(BASE);
  });
  it("closes several when it goes back several", () => expect(arrive(ALL, 0)).toEqual(BASE));
  it("arriving forward, where a layer was closed, opens nothing", () => {
    expect(arrive(BASE, 2)).toEqual(BASE);
    expect(arrive(ONE, 3)).toEqual(ONE);
  });
  it("on an entry with no depth (the router rewrote it) closes nothing", () => expect(arrive(ALL, null)).toEqual(ALL));
});

describe("Escape", () => {
  it("closes the layer Back would", () => {
    for (const layers of [ALL, CARD, ONE]) expect(escape(layers, false)).toEqual({ do: "close", to: arrive(layers, depthOf(layers) - 1) });
  });
  it("with nothing open returns a Diorama camera to Orbit", () => expect(escape(BASE, true)).toEqual({ do: "orbit" }));
  it("with nothing open and the camera in Orbit does nothing: it never leaves the site", () => expect(escape(BASE, false)).toEqual({ do: "nothing" }));
});

describe("the depth kept in a history entry's state", () => {
  it("joins whatever the entry has, the router's own included", () => {
    const state = stamp({ ...NEXT, other: 2 }, 2);
    expect(state).toMatchObject({ ...NEXT, other: 2 });
    expect(stamp.read(state)).toBe(2);
  });
  it("is joined to nothing at all", () => expect(stamp.read(stamp(null, 0))).toBe(0));
  it("is null on an entry without it, or with something else there", () => {
    expect(stamp.read(null)).toBeNull();
    expect(stamp.read(NEXT)).toBeNull();
    for (const bad of ["2", -1, 1.5, Number.NaN]) expect(stamp.read({ ...NEXT, atcLayers: bad })).toBeNull();
  });
});
