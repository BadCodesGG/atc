import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeBrowser, ROUTERS } from "./__fixtures__/fake-browser";
import { PageAddress } from "./page-address";

const AT = "https://atc.test/?airport=atl#map=7/32.3/-97.1";
const PANNED = "https://atc.test/?airport=atl#map=7/33/-97";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** A page on the router, with its address started and the arrivals it was told of. */
function page(browser = new FakeBrowser(AT), router = true) {
  if (router) browser.router();
  const address = new PageAddress(browser);
  const arrivals: [number, boolean][] = [];
  const stop = address.start((depth, asked) => void arrivals.push([depth, asked]));
  return { browser, address, arrivals, stop };
}

describe("a write of the address", () => {
  it("is the router's address too, so a refresh keeps it", () => {
    const { browser, address } = page();
    address.write(PANNED);
    browser.refresh();
    expect(browser.location.href).toBe(PANNED);
  });
  it("keeps the router's state and the entry's depth", () => {
    const { browser, address } = page();
    address.push();
    address.write(PANNED);
    expect(browser.history.state).toEqual({ ...ROUTERS, atcLayers: 1 });
  });
  it("before the router listens keeps its state at once, and is the router's a microtask later", async () => {
    const { browser, address } = page(new FakeBrowser(AT), false);
    address.write(PANNED);
    expect(browser.history.state).toEqual({ ...ROUTERS, atcLayers: 0 });
    browser.router();
    browser.routerUrl = AT;
    await Promise.resolve();
    browser.refresh();
    expect(browser.location.href).toBe(PANNED);
  });
  it("with no router at all is written once", async () => {
    const { browser, address } = page(new FakeBrowser(AT, null), false);
    address.write(PANNED);
    await Promise.resolve();
    expect([browser.location.href, browser.entries.length]).toEqual([PANNED, 1]);
  });
});

describe("an entry of the page's", () => {
  it("is one deeper at the same address, which the router does not hear of", () => {
    const { browser, address } = page();
    address.push();
    expect([browser.entries.length, browser.index, address.depth, browser.location.href]).toEqual([2, 1, 1, AT]);
    expect(browser.history.state).toEqual({ ...ROUTERS, atcLayers: 1 });
  });
  it("gone back from keeps the page's address, unheard by the router and by what listens to the hash", () => {
    const { browser, address, arrivals } = page();
    address.push();
    address.write(PANNED);
    browser.press(-1);
    expect(browser.location.href).toBe(PANNED);
    expect(browser.history.state).toEqual({ ...ROUTERS, atcLayers: 0 });
    expect([browser.traversed, browser.heard, arrivals, address.depth]).toEqual([[], [], [[0, false]], 0]);
  });
  it("gone back from after a refresh dropped its depth does too", () => {
    const { browser, address, arrivals } = page();
    browser.refresh();
    address.push();
    address.write(PANNED);
    browser.refresh();
    browser.press(-1);
    expect([browser.location.href, arrivals, browser.reloads]).toEqual([PANNED, [[0, false]], 0]);
  });
  it("leaves the next hash edited by hand to be heard, whether its own changed the hash or not", () => {
    for (const moved of [true, false]) {
      const { browser, address } = page();
      address.push();
      if (moved) address.write(PANNED);
      browser.press(-1);
      browser.edit(moved ? AT : PANNED);
      expect(browser.heard).toEqual([moved ? AT : PANNED]);
    }
  });
  it("pushed before the router listens has its state", () => {
    const { browser, address } = page(new FakeBrowser(AT), false);
    address.push();
    expect(browser.history.state).toEqual({ ...ROUTERS, atcLayers: 1 });
  });
  it("pushed is in front of the last one: an entry between, its depth gone, is the browser's", () => {
    const { browser, address, arrivals } = page();
    address.push();
    address.push();
    browser.entries[1].state = { ...ROUTERS };
    browser.press(-1);
    expect(arrivals).toEqual([]);
  });
  it("pushed in the place of the ones in front leaves none to go forward to", () => {
    const older = new FakeBrowser(AT);
    older.older = true;
    const { browser, address, arrivals } = page(older);
    address.push();
    browser.press(-1);
    address.push();
    // An entry behind whose depth is gone is the browser's, not one in front.
    browser.entries[0].state = { ...ROUTERS };
    browser.press(-1);
    expect(arrivals).toEqual([[0, false]]);
  });
  it("gone forward to is told by its depth, or as the one in front when a refresh dropped it", () => {
    for (const [dropped, older] of [[false, false], [true, false], [false, true], [true, true]]) {
      const made = new FakeBrowser(AT);
      made.older = older;
      const { browser, address, arrivals } = page(made);
      address.push();
      if (dropped) browser.refresh();
      browser.press(-1);
      address.write(PANNED);
      browser.press(1);
      expect([arrivals, address.depth, browser.location.href, browser.traversed]).toEqual([[[0, false], [1, false]], 1, PANNED, []]);
    }
  });
});

describe("a parameter dropped", () => {
  it("goes from the address, and from the router's, with the rest kept", () => {
    const { browser, address } = page();
    address.drop("airport");
    browser.refresh();
    expect(browser.location.href).toBe("https://atc.test/#map=7/32.3/-97.1");
  });
  it("that is not there writes nothing", () => {
    const { browser, address } = page();
    const entry = browser.entries[0];
    address.drop("camera");
    expect(browser.entries[0]).toBe(entry);
  });
});

describe("a refresh that dropped a depth", () => {
  it("behind an address edited by hand is not taken for one in front: the site is not left", () => {
    const { browser, address, arrivals } = page();
    browser.refresh();
    browser.edit(PANNED);
    address.push();
    browser.press(-1);
    browser.press(-1);
    expect([browser.index, browser.location.href, arrivals, browser.left]).toEqual([0, AT, [[0, false]], false]);
  });
  it("is undone as the page goes, for a reload to read", () => {
    const { browser, address } = page();
    address.push();
    browser.refresh();
    browser.hide();
    expect(browser.history.state).toEqual({ ...ROUTERS, atcLayers: 1 });
  });
});

describe("a traversal the page asks for", () => {
  it("is told as asked for, once it arrives, and holds others until then", () => {
    const { browser, address, arrivals } = page();
    address.push();
    address.push();
    address.back(2);
    expect([address.traversing, address.depth, arrivals]).toEqual([true, 2, []]);
    browser.arrive();
    expect([address.traversing, address.depth, arrivals]).toEqual([false, 0, [[0, true]]]);
  });
  it("is told as asked for on an entry with nothing in it", () => {
    const { browser, address, arrivals } = page();
    address.push();
    browser.entries[0].state = null;
    address.back(1);
    browser.arrive();
    expect([arrivals, address.depth]).toEqual([[[0, true]], 0]);
  });
  it("is not what was asked for when the reader pressed Back first", () => {
    const { browser, address, arrivals } = page();
    address.push();
    address.push();
    address.push();
    address.back(1);
    browser.press(-2);
    expect(arrivals).toEqual([[1, false]]);
  });
  it("refused is let go of after a second, and no sooner", () => {
    const { address } = page();
    address.push();
    address.back(1);
    vi.advanceTimersByTime(999);
    expect(address.traversing).toBe(true);
    vi.advanceTimersByTime(1);
    expect(address.traversing).toBe(false);
  });
  it("arrived leaves a later one its whole second", () => {
    const { browser, address } = page();
    address.push();
    address.push();
    address.back(1);
    browser.arrive();
    vi.advanceTimersByTime(500);
    address.back(1);
    vi.advanceTimersByTime(700);
    expect(address.traversing).toBe(true);
  });
});

describe("an address edited by hand", () => {
  it("is heard, is the router's, and is the page's own from then on", () => {
    const { browser, address, arrivals } = page();
    browser.edit(PANNED);
    expect([browser.heard, arrivals]).toEqual([[PANNED], []]);
    expect(browser.history.state).toEqual({ ...ROUTERS, atcLayers: 0 });
    browser.refresh();
    expect(browser.location.href).toBe(PANNED);
    address.push();
    browser.press(-1);
    expect(browser.location.href).toBe(PANNED);
  });
  it("gone back from is the browser's: the router and the hash hear of it", () => {
    const { browser, arrivals } = page();
    browser.edit(PANNED);
    browser.heard.length = 0;
    browser.press(-1);
    expect([browser.location.href, browser.heard, browser.traversed, arrivals, browser.reloads]).toEqual([AT, [AT], [AT], [], 0]);
  });
  it("gone back from is the browser's on an entry a refresh dropped the depth from", () => {
    const { browser, arrivals } = page();
    browser.refresh();
    browser.edit(PANNED);
    browser.press(-1);
    expect([browser.location.href, arrivals]).toEqual([AT, []]);
  });
});

describe("the page opened", () => {
  it("marks the entry it opens on, adding none", () => {
    const { browser } = page();
    expect([browser.entries.length, browser.history.state]).toEqual([1, { ...ROUTERS, atcLayers: 0 }]);
  });
  it("reads the depth of an entry a reload left it on", () => {
    expect(page(new FakeBrowser(AT, { ...ROUTERS, atcLayers: 2 })).address.depth).toBe(2);
  });
  it("stopped hears nothing more", () => {
    const { browser, address, arrivals, stop } = page();
    address.push();
    address.write(PANNED);
    stop();
    browser.press(-1);
    expect([arrivals, browser.traversed, browser.heard]).toEqual([[], [AT], [AT]]);
    expect(browser.listening).toEqual(["hashchange", "popstate"]);
  });
});
