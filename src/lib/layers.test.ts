import { describe, expect, it } from "vitest";
import { arrive, BASE, cardOf, change, depthOf, escape, type Layers, layersOf, shownHeight, stamp, steps, top, withPick } from "./layers";
import { HEIGHTS } from "./sheet";

const NEXT = { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: { tree: 1 } };
const ONE: Layers = { ...BASE, height: "half" };
const CARD: Layers = { ...BASE, card: true, height: "half" };
const ALL: Layers = { ...BASE, over: "search", card: true, height: "full" };
const LINK: Layers = { ...BASE, link: true };

describe("the open layers", () => {
  it("are search or menu, the card and a raised height, the last opened on top", () => {
    expect(layersOf(BASE)).toEqual([]);
    expect(layersOf(ALL)).toEqual(["height", "card", "search"]);
    expect([top(ALL), top(CARD), top(ONE), top(BASE)]).toEqual(["search", "card", "height", null]);
  });
  it("have one history entry each", () => expect([BASE, ONE, CARD, ALL].map(depthOf)).toEqual([0, 1, 2, 3]));
});

describe("a link's card", () => {
  it("is open under everything else, and has no entry", () => {
    expect(layersOf({ ...LINK, over: "menu", height: "half" })).toEqual(["link", "height", "menu"]);
    expect([LINK, { ...LINK, height: "half" as const }].map(depthOf)).toEqual([0, 1]);
  });
  it("stays as Back closes what is over it, and Escape alone closes it", () => {
    expect(arrive({ ...LINK, over: "menu", height: "half" }, 0)).toEqual(LINK);
    expect(escape({ ...LINK, height: "half" }, false)).toEqual({ do: "close", to: LINK });
    expect(escape(LINK, true)).toEqual({ do: "close", to: BASE });
  });
});

describe("the card a view's flight has", () => {
  const none = { card: false, link: false };
  it("is none with nothing picked, whatever is featured", () => {
    expect(cardOf({ pick: null, linked: null, followed: null })).toEqual(none);
    expect(cardOf({ pick: null, linked: null, followed: "c" })).toEqual(none);
    expect(cardOf({ pick: null, linked: "b", followed: "c" })).toEqual(none);
  });
  it("is a pick's, entry and all", () => {
    expect(cardOf({ pick: "a", linked: null, followed: null })).toEqual({ card: true, link: false });
    expect(cardOf({ pick: "a", linked: "b", followed: "c" })).toEqual({ card: true, link: false });
  });
  it("is the link's own while its flight is the one picked", () => expect(cardOf({ pick: "a", linked: "a", followed: null })).toEqual({ card: false, link: true }));
  it("is none for a followed flight, a link's too: nothing closes it", () => {
    expect(cardOf({ pick: "a", linked: null, followed: "a" })).toEqual(none);
    expect(cardOf({ pick: "a", linked: "a", followed: "a" })).toEqual(none);
  });
});

describe("the height the Sheet shows", () => {
  it("is Full under search and Half under the menu, and its own again as they close", () => {
    for (const height of HEIGHTS) {
      const own = { ...BASE, height };
      expect(shownHeight(own)).toBe(height);
      const search: Layers = { ...own, over: "search" };
      expect(shownHeight(search)).toBe("full");
      expect(shownHeight(arrive(search, depthOf(own)))).toBe(height);
      const menu: Layers = { ...own, over: "menu" };
      expect(shownHeight(menu)).toBe("half");
      expect(shownHeight(arrive(menu, depthOf(own)))).toBe(height);
    }
  });
  it("is Half after a pick, raised from Tucked and lowered from Full or from search", () => {
    for (const height of HEIGHTS) {
      const picked = withPick({ ...BASE, height, over: "search" });
      expect(picked).toEqual({ ...BASE, card: true, height: "half" });
      expect(shownHeight(picked)).toBe("half");
    }
    expect(withPick({ ...LINK, over: "menu" }).link).toBe(false);
  });
});

describe("the entries for a depth", () => {
  it("are pushed up to it, or gone back over", () => {
    expect(steps(1, 3)).toEqual({ push: [2, 3], back: 0 });
    expect(steps(3, 1)).toEqual({ push: [], back: 2 });
    expect(steps(2, 2)).toEqual({ push: [], back: 0 });
  });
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

describe("Overhead", () => {
  const OVER: Layers = { ...BASE, height: "half", overhead: true };
  it("is one layer over the height and under a card picked from it, with one entry", () => {
    expect(layersOf({ ...OVER, card: true, over: "menu" })).toEqual(["height", "overhead", "card", "menu"]);
    expect(depthOf(OVER) - depthOf(ONE)).toBe(1);
    expect(depthOf({ ...BASE, overhead: true })).toBe(1);
  });
  it("Back closes a card picked from it first, then Overhead, then the height", () => {
    const picked = withPick(OVER);
    expect(picked.overhead).toBe(true);
    const a = arrive(picked, depthOf(picked) - 1);
    expect(a).toEqual({ ...OVER, height: picked.height });
    expect(arrive(a, depthOf(a) - 1)).toEqual({ ...BASE, height: picked.height });
  });
  it("Escape closes it as Back would", () => expect(escape(OVER, true)).toEqual({ do: "close", to: ONE }));
});
