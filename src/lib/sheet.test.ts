import { describe, expect, it } from "vitest";
import { afterMapTap, atListTop, covered, cycle, dragEnd, freeStrip, HEIGHTS, overHeight, sheetHeights, type SheetFrame, START, tapFlightOf, tuckFor3D } from "./sheet";

const at = { tucked: 100, half: 400, full: 800 };

describe("the Sheet's heights", () => {
  it("opens Tucked", () => expect(START).toBe("tucked"));
  it("measures them on a phone: one title row, what the state needs up to 56%, and a strip of map above Full", () => {
    expect(sheetHeights(800, 440)).toEqual({ tucked: 100, half: 440, full: 700 });
    expect(sheetHeights(568, 440)).toEqual({ tucked: 100, half: 318, full: 468 });
  });
  it("keeps the home bar's inset under the content", () => {
    expect(sheetHeights(800, 296, { inset: 34 })).toEqual({ tucked: 134, half: 330, full: 700 });
  });
  it("never has a height above the next one, however short the screen", () => {
    const h = sheetHeights(230, 440, { inset: 34 });
    expect(h.tucked).toBeLessThanOrEqual(h.half);
    expect(h.half).toBeLessThanOrEqual(h.full);
    expect(sheetHeights(150, 440)).toEqual({ tucked: 50, half: 50, full: 50 });
    expect(sheetHeights(80, 440)).toEqual({ tucked: 0, half: 0, full: 0 });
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
  it("reads what a tap may let go of from the flight selected and the one followed", () => {
    expect(tapFlightOf(null, null)).toEqual({ picked: false, following: false });
    expect(tapFlightOf(null, "a37fb0")).toEqual({ picked: false, following: false });
    expect(tapFlightOf("ab197e", "a37fb0")).toEqual({ picked: true, following: false });
    expect(tapFlightOf("ab197e", null)).toEqual({ picked: true, following: false });
    expect(tapFlightOf("a37fb0", "a37fb0")).toEqual({ picked: true, following: true });
  });
  it("a 3D camera tucks; Map leaves the height", () => {
    expect(tuckFor3D("full", "chase")).toBe("tucked");
    expect(tuckFor3D("half", "map")).toBe("half");
  });
});

describe("the Sheet's heights around what is on the page", () => {
  it("has room for a title row of large text at Tucked and at Half", () => {
    expect(sheetHeights(800, 60, { title: 130, inset: 20 })).toEqual({ tucked: 150, half: 150, full: 700 });
    expect(sheetHeights(800, 440, { title: 60 }).tucked).toBe(100);
  });
  it("stops Full short of a notice under the top bar, and of a notch above it", () => {
    expect(sheetHeights(800, 440, { top: 68 }).full).toBe(700);
    expect(sheetHeights(800, 440, { top: 124 }).full).toBe(660);
  });
  it("closes search and the menu where they are pulled down to Tucked", () => {
    expect(HEIGHTS.map(overHeight)).toEqual([null, "half", "full"]);
  });
});

describe("what the Sheet leaves of the map", () => {
  const screen = { width: 390, height: 844 };
  const phone: SheetFrame = { docked: false, hidden: false, height: "tucked", measures: { tucked: 100, half: 400, full: 744 }, left: 0, top: 68 };
  const wide: SheetFrame = { ...phone, docked: true, left: 864, top: 68 };
  it("covers the foot of a phone, as high as it has settled", () => {
    expect(covered(phone, screen)).toEqual({ left: 0, top: 744, right: 390, bottom: 844 });
    expect(covered({ ...phone, height: "full" }, screen)?.top).toBe(100);
  });
  it("leaves the strip under the top bar, and at Full the strip Half leaves", () => {
    expect(freeStrip(phone, screen)).toEqual({ left: 0, top: 68, right: 390, bottom: 744 });
    expect(freeStrip({ ...phone, height: "half" }, screen).bottom).toBe(444);
    expect(freeStrip({ ...phone, height: "full" }, screen).bottom).toBe(444);
    expect(freeStrip({ ...phone, top: 800 }, screen).bottom).toBe(800);
  });
  it("leaves the map left of a docked panel, and all of it once that is hidden", () => {
    expect(freeStrip(wide, { width: 1280, height: 800 })).toEqual({ left: 0, top: 68, right: 864, bottom: 800 });
    expect(covered({ ...wide, hidden: true }, { width: 1280, height: 800 })).toBeNull();
    expect(freeStrip({ ...wide, hidden: true }, { width: 1280, height: 800 }).right).toBe(1280);
  });
});
