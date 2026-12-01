import { describe, expect, it } from "vitest";
import { afterMapTap, atListTop, closeSearch, cycle, dragEnd, HEIGHTS, openSearch, raiseForPick, sheetHeights, START, tuckFor3D } from "./sheet";

const at = { tucked: 100, half: 400, full: 800 };

describe("the Sheet's heights", () => {
  it("opens Tucked", () => expect(START).toBe("tucked"));
  it("measures them on a phone: one title row, what the state needs up to 56%, and a strip of map above Full", () => {
    expect(sheetHeights(800, 440)).toEqual({ tucked: 100, half: 440, full: 700 });
    expect(sheetHeights(568, 440)).toEqual({ tucked: 100, half: 318, full: 468 });
  });
  it("keeps the home bar's inset under the content", () => {
    expect(sheetHeights(800, 296, 34)).toEqual({ tucked: 134, half: 330, full: 700 });
  });
  it("never has a height above the next one, however short the screen", () => {
    const h = sheetHeights(230, 440, 34);
    expect(h.tucked).toBeLessThanOrEqual(h.half);
    expect(h.half).toBeLessThanOrEqual(h.full);
  });
  it("reaches each height from the handle in turn, and comes back round", () => {
    expect(HEIGHTS.map(cycle)).toEqual(["half", "full", "tucked"]);
  });
});

describe("a drag", () => {
  it("settles at the nearest height", () => {
    expect(dragEnd("tucked", at, 100, 240, 900)).toBe("tucked");
    expect(dragEnd("tucked", at, 100, 260, 900)).toBe("half");
    expect(dragEnd("tucked", at, 100, 700, 900)).toBe("full");
    expect(dragEnd("full", at, 800, 120, 900)).toBe("tucked");
  });
  it("is a flick when quick and short, and goes one step its way", () => {
    expect(dragEnd("tucked", at, 100, 150, 120)).toBe("half");
    expect(dragEnd("half", at, 400, 450, 120)).toBe("full");
    expect(dragEnd("half", at, 400, 350, 120)).toBe("tucked");
    expect(dragEnd("full", at, 800, 700, 120)).toBe("half");
  });
  it("stays at the end it is flicked past", () => {
    expect(dragEnd("full", at, 800, 850, 120)).toBe("full");
    expect(dragEnd("tucked", at, 100, 60, 120)).toBe("tucked");
  });
  it("is no flick when slow, tiny or long", () => {
    expect(dragEnd("half", at, 400, 450, 400)).toBe("half");
    expect(dragEnd("half", at, 400, 420, 100)).toBe("half");
    expect(dragEnd("tucked", at, 100, 760, 200)).toBe("full");
  });
  it("scrolls the list first at Full, and lowers the Sheet only by a pull at its top", () => {
    expect(atListTop("full", 30, 40)).toBe(false);
    expect(atListTop("full", 0, 40)).toBe(true);
    expect(atListTop("full", 0, -40)).toBe(false);
  });
  it("moves the Sheet at Half and Tucked, whatever the list", () => {
    expect(atListTop("half", 30, -40)).toBe(true);
    expect(atListTop("tucked", 0, 40)).toBe(true);
  });
});

describe("what the reader does", () => {
  it("a tap on the map tucks first, then deselects", () => {
    expect(afterMapTap("full", { picked: true, following: false })).toEqual({ height: "tucked", deselect: false });
    expect(afterMapTap("half", { picked: true, following: false })).toEqual({ height: "tucked", deselect: false });
    expect(afterMapTap("tucked", { picked: true, following: false })).toEqual({ height: "tucked", deselect: true });
  });
  it("a tap never drops a followed flight, and has nothing to drop with none picked", () => {
    expect(afterMapTap("tucked", { picked: true, following: true }).deselect).toBe(false);
    expect(afterMapTap("tucked", { picked: false, following: false }).deselect).toBe(false);
  });
  it("a pick raises to Half, and lowers a Sheet that is Full to it so the map shows the flight", () => {
    expect(HEIGHTS.map(raiseForPick)).toEqual(["half", "half", "half"]);
  });
  it("a 3D camera tucks; Map leaves the height", () => {
    expect(tuckFor3D("full", "chase")).toBe("tucked");
    expect(tuckFor3D("half", "map")).toBe("half");
  });
  it("search goes Full, and gives the earlier height back", () => {
    for (const h of HEIGHTS) {
      const open = openSearch(h);
      expect(open.height).toBe("full");
      expect(closeSearch(open)).toBe(h);
    }
  });
});
