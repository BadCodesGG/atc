import { describe, expect, it, vi } from "vitest";
import { FakeBrowser, ROUTERS } from "./__fixtures__/fake-browser";
import { BASE } from "./layers";
import { PageAddress } from "./page-address";
import { PageLayers } from "./page-layers";

const AT = "https://atc.test/?airport=atl#map=7/32.3/-97.1";
const NONE = { card: false, link: false };
const PICK = { card: true, link: false };
const LINK = { card: false, link: true };

/** The page's changes are settled a microtask after, and the traversals they ask for happen. */
async function settled(browser: FakeBrowser) {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
    browser.arrive();
  }
}

async function page(browser = new FakeBrowser(AT)) {
  browser.router();
  let press: (e: KeyboardEvent) => void = () => {};
  const keys = { addEventListener: (_: string, l: (e: KeyboardEvent) => void) => void (press = l), removeEventListener: () => void (press = () => {}) };
  const layers = new PageLayers(new PageAddress(browser), keys);
  const stop = layers.start();
  await settled(browser);
  const key = (name: string, defaultPrevented = false) => {
    const preventDefault = vi.fn();
    press({ key: name, defaultPrevented, preventDefault } as unknown as KeyboardEvent);
    return preventDefault.mock.calls.length > 0;
  };
  /** A menu as a component has it: open until told to close, and it says when it has closed. */
  const menu = (kind: "search" | "menu" = "menu") => {
    const m = { open: true, replaced: null as boolean | null, release: () => {} };
    m.release = layers.openOver(kind, (replaced) => {
      m.open = false;
      m.replaced = replaced;
      m.release();
    });
    return m;
  };
  return { browser, layers, key, menu, stop, depth: () => (browser.history.state as { atcLayers: number }).atcLayers };
}

describe("a layer opened", () => {
  it("adds one entry, and closed by its own control leaves none", async () => {
    const { browser, menu, depth } = await page();
    const m = menu();
    await settled(browser);
    expect([browser.index, depth()]).toEqual([1, 1]);
    m.release();
    await settled(browser);
    expect([browser.index, depth(), browser.left]).toEqual([0, 0, false]);
  });
  it("in the place of another closes it, with one entry between them", async () => {
    const { browser, menu, layers } = await page();
    const first = menu();
    await settled(browser);
    const second = menu("search");
    await settled(browser);
    expect([first.open, first.replaced, second.open, browser.index, browser.entries.length]).toEqual([false, true, true, 1, 2]);
    expect(layers.layers.over).toBe("search");
    // The first one's own word that it has closed comes late, and is nothing to the second.
    first.release();
    await settled(browser);
    expect([layers.layers.over, browser.index]).toEqual(["search", 1]);
  });
  it("before the browser has gone back for the last one keeps its place, and gets its entry after", async () => {
    const { browser, menu, depth } = await page();
    const first = menu();
    await settled(browser);
    first.release();
    await Promise.resolve();
    const second = menu();
    await Promise.resolve();
    expect(browser.index).toBe(1);
    await settled(browser);
    expect([second.open, browser.index, depth(), browser.entries.length]).toEqual([true, 1, 1, 2]);
  });
  it("before the page listens gets its entry when it does", async () => {
    const browser = new FakeBrowser(AT);
    browser.router();
    const layers = new PageLayers(new PageAddress(browser), { addEventListener: () => {}, removeEventListener: () => {} });
    layers.openOver("menu", () => {});
    await settled(browser);
    expect(browser.index).toBe(0);
    layers.start();
    await settled(browser);
    expect(browser.index).toBe(1);
  });
  it("by a link has no entry", async () => {
    const { browser, layers } = await page();
    layers.setCard(LINK, () => {});
    await settled(browser);
    expect([browser.entries.length, layers.layers]).toEqual([1, { ...BASE, link: true }]);
  });
});

describe("Back", () => {
  it("closes the top layer, one a press, then leaves", async () => {
    const { browser, layers, menu } = await page();
    const closed: string[] = [];
    layers.setHeight("half", () => void closed.push("height"));
    layers.setCard(PICK, () => void closed.push("card"));
    const m = menu();
    await settled(browser);
    expect(browser.index).toBe(3);
    browser.press(-1);
    expect([m.open, m.replaced, closed]).toEqual([false, false, []]);
    browser.press(-1);
    expect(closed).toEqual(["card"]);
    browser.press(-1);
    expect(closed).toEqual(["card", "height"]);
    await settled(browser);
    expect([browser.left, layers.layers]).toEqual([false, BASE]);
    browser.press(-1);
    expect(browser.left).toBe(true);
  });
  it("several at once closes as many", async () => {
    const { browser, layers, menu } = await page();
    const card = vi.fn();
    layers.setCard(PICK, card);
    const m = menu();
    await settled(browser);
    browser.press(-2);
    await settled(browser);
    expect([m.open, card.mock.calls.length, browser.index]).toEqual([false, 1, 0]);
  });
  it("leaves the site from a link's card", async () => {
    const { browser, layers } = await page();
    const card = vi.fn();
    layers.setCard(LINK, card);
    await settled(browser);
    browser.press(-1);
    expect([browser.left, card.mock.calls.length]).toEqual([true, 0]);
  });
  it("after a refresh closes the layer all the same", async () => {
    const { browser, menu } = await page();
    const m = menu();
    await settled(browser);
    browser.refresh();
    browser.press(-1);
    await settled(browser);
    expect([m.open, browser.index, browser.left]).toEqual([false, 0, false]);
  });
  it("pressed while the page is going back itself closes what is below", async () => {
    const { browser, layers, menu } = await page();
    const card = vi.fn();
    layers.setCard(PICK, card);
    const m = menu();
    await settled(browser);
    m.release();
    await Promise.resolve();
    browser.press(-2);
    await Promise.resolve();
    expect([card.mock.calls.length, browser.index, layers.layers]).toEqual([1, 0, BASE]);
  });
});

describe("Forward", () => {
  it("to where a layer was opens nothing, and is gone back from, with or without its depth", async () => {
    for (const dropped of [false, true]) {
      const { browser, menu, layers, depth } = await page();
      menu();
      await settled(browser);
      if (dropped) browser.refresh();
      browser.press(-1);
      await settled(browser);
      browser.press(1);
      await settled(browser);
      expect([layers.layers, browser.index, depth(), browser.left]).toEqual([BASE, 0, 0, false]);
    }
  });
  it("over several is gone back from over all of them", async () => {
    const { browser, menu, layers } = await page();
    layers.setCard(PICK, () => {});
    menu();
    await settled(browser);
    browser.press(-2);
    await settled(browser);
    browser.press(2);
    await settled(browser);
    expect([browser.index, browser.left]).toEqual([0, false]);
  });
});

describe("a page loaded on an entry that had layers open", () => {
  it("goes back over them, so that Back then leaves the site", async () => {
    const browser = new FakeBrowser(AT, { ...ROUTERS, atcLayers: 0 });
    browser.entries.push({ state: { ...ROUTERS, atcLayers: 1 }, url: AT }, { state: { ...ROUTERS, atcLayers: 2 }, url: `${AT}0` });
    browser.index = 2;
    await page(browser);
    expect([browser.index, browser.location.href]).toEqual([0, `${AT}0`]);
    browser.press(-1);
    expect(browser.left).toBe(true);
  });
});

describe("Escape", () => {
  it("closes the layer Back would, and goes back over its entry", async () => {
    const { browser, layers, menu, key } = await page();
    const card = vi.fn();
    layers.setCard(PICK, card);
    const m = menu();
    await settled(browser);
    expect(key("Escape")).toBe(true);
    await settled(browser);
    expect([m.open, card.mock.calls.length, browser.index]).toEqual([false, 0, 1]);
    key("Escape");
    await settled(browser);
    expect([card.mock.calls.length, browser.index, browser.left]).toEqual([1, 0, false]);
  });
  it("closes a link's card, with nothing asked of the history", async () => {
    const { browser, layers, key } = await page();
    const card = vi.fn();
    layers.setCard(LINK, card);
    await settled(browser);
    expect(key("Escape")).toBe(true);
    await settled(browser);
    expect([card.mock.calls.length, layers.layers, browser.entries.length, browser.left]).toEqual([1, BASE, 1, false]);
  });
  it("with nothing open returns a Diorama camera to Orbit, and never leaves", async () => {
    const { browser, layers, key, menu } = await page();
    let mode = "drone";
    layers.setCamera({ on: () => mode !== "orbit", toOrbit: () => void (mode = "orbit") });
    const m = menu();
    await settled(browser);
    key("Escape");
    expect([m.open, mode]).toEqual([false, "drone"]);
    expect(key("Escape")).toBe(true);
    expect(mode).toBe("orbit");
    expect(key("Escape")).toBe(false);
    await settled(browser);
    expect([browser.left, browser.index]).toEqual([false, 0]);
  });
  it("with no camera to return does nothing", async () => {
    const { layers, key } = await page();
    layers.setCamera(null);
    expect(key("Escape")).toBe(false);
  });
  it("already used by what has the focus, and any other key, are left alone", async () => {
    const { browser, key, menu } = await page();
    const m = menu();
    await settled(browser);
    expect([key("Escape", true), key("a"), m.open]).toEqual([false, false, true]);
  });
});

describe("the card and the height", () => {
  it("are gone back over when the page lets go of them", async () => {
    const { browser, layers } = await page();
    layers.setCard(PICK, () => {});
    layers.setHeight("half", () => {});
    await settled(browser);
    expect(browser.index).toBe(2);
    layers.setCard(NONE, () => {});
    layers.setHeight("tucked", () => {});
    await settled(browser);
    expect([browser.index, browser.left]).toEqual([0, false]);
  });
  it("change places with no entry of their own: a pick from the open list", async () => {
    const { browser, layers } = await page();
    layers.setHeight("half", () => {});
    await settled(browser);
    layers.setHeight("tucked", () => {});
    layers.setCard(PICK, () => {});
    await settled(browser);
    expect([browser.index, browser.entries.length]).toEqual([1, 2]);
  });
});

describe("the Sheet raised under a card", () => {
  it("keeps its height as the card is closed, and is tucked after it", async () => {
    for (const how of ["Back", "Escape"]) {
      const { browser, layers, key } = await page();
      const press = () => (how === "Back" ? browser.press(-1) : key("Escape"));
      const closed: string[] = [];
      layers.setCard(PICK, () => void closed.push("card"));
      await settled(browser);
      layers.setHeight("half", () => (closed.push("height"), layers.setHeight("tucked", () => {})));
      await settled(browser);
      expect([browser.index, browser.entries.length]).toEqual([2, 3]);
      press();
      await settled(browser);
      expect([closed, browser.index, layers.layers.height]).toEqual([["card"], 1, "half"]);
      press();
      await settled(browser);
      expect([closed, browser.index, browser.left]).toEqual([["card", "height"], 0, false]);
    }
  });
  it("gives way to a card picked from it, which a change elsewhere does not bring back once closed", async () => {
    const { browser, layers, key, menu } = await page();
    layers.setCard(PICK, () => {});
    await settled(browser);
    key("Escape");
    const m = menu();
    await settled(browser);
    expect([m.open, layers.layers, browser.index]).toEqual([true, { ...BASE, over: "menu" }, 1]);
  });
});

describe("the page gone", () => {
  it("hears no key and asks nothing more of the history", async () => {
    const { browser, key, menu, stop } = await page();
    const m = menu();
    await settled(browser);
    stop();
    expect([key("Escape"), m.open]).toEqual([false, true]);
    m.release();
    await settled(browser);
    expect(browser.index).toBe(1);
    browser.press(-1);
    expect(browser.traversed).toEqual([AT]);
  });
});

describe("Overhead", () => {
  it("has one entry, which Back and Escape close, and is gone back over when closed by its own control", async () => {
    for (const how of ["Back", "Escape", "own"]) {
      const { browser, layers, key } = await page();
      const closed: string[] = [];
      layers.setOverhead(true, () => void closed.push("overhead"));
      await settled(browser);
      expect([browser.index, layers.layers.overhead]).toEqual([1, true]);
      if (how === "Back") browser.press(-1);
      else if (how === "Escape") key("Escape");
      else layers.setOverhead(false, () => {});
      await settled(browser);
      expect([closed, browser.index, browser.left, layers.layers.overhead]).toEqual([how === "own" ? [] : ["overhead"], 0, false, false]);
    }
  });
  it("stays under a card picked from it, which Back closes first", async () => {
    const { browser, layers } = await page();
    const closed: string[] = [];
    layers.setOverhead(true, () => void closed.push("overhead"));
    await settled(browser);
    layers.setCard(PICK, () => void closed.push("card"));
    await settled(browser);
    expect(browser.index).toBe(2);
    browser.press(-1);
    await settled(browser);
    expect([closed, layers.layers.overhead]).toEqual([["card"], true]);
    browser.press(-1);
    await settled(browser);
    expect([closed, browser.index, browser.left]).toEqual([["card", "overhead"], 0, false]);
  });
});
