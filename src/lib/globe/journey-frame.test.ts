import { describe, expect, it } from "vitest";
import { freeBand, frameShift } from "./journey-frame";

describe("freeBand", () => {
  it("is the strip of map the Sheet leaves on a phone, between the top bar and the Sheet, with air at each edge", () => {
    expect(freeBand({ left: 0, top: 68, right: 390, bottom: 472 })).toEqual({ left: 16, right: 374, top: 80, bottom: 460 });
  });

  it("stops short of the docked panel beside it, at every height of the window", () => {
    expect(freeBand({ left: 0, top: 68, right: 880, bottom: 800 })).toEqual({ left: 16, right: 864, top: 80, bottom: 788 });
    expect(freeBand({ left: 0, top: 68, right: 420, bottom: 1180 }).right).toBe(404);
  });

  it("keeps a usable height and width when the strip is thin", () => {
    const squeezed = freeBand({ left: 0, top: 68, right: 390, bottom: 100 });
    expect(squeezed.bottom - squeezed.top).toBe(120);
    const narrow = freeBand({ left: 0, top: 68, right: 60, bottom: 800 });
    expect(narrow.right - narrow.left).toBe(120);
  });
});

describe("frameShift", () => {
  const band = { left: 16, right: 374, top: 347, bottom: 648 };

  it("leaves points already inside the band, with the room for their marks, where they are", () => {
    expect(frameShift([{ x: 200, y: 400 }, { x: 250, y: 600 }], band)).toEqual({ scale: 1, dx: 0, dy: 0 });
  });

  it("moves them the shortest way in when they are under the card or past the controls", () => {
    // Two points 100 px apart, the upper under the card: the whole pair moves down by what puts it 22 px inside the top.
    expect(frameShift([{ x: 200, y: 300 }, { x: 230, y: 400 }], band)).toEqual({ scale: 1, dx: 0, dy: 347 + 22 - 300 });
    expect(frameShift([{ x: 200, y: 600 }, { x: 230, y: 700 }], band)).toEqual({ scale: 1, dx: 0, dy: 648 - 22 - 700 });
    expect(frameShift([{ x: 10, y: 450 }, { x: 40, y: 500 }], band)).toEqual({ scale: 1, dx: 16 + 22 - 10, dy: 0 });
  });

  it("shrinks them to fit when they are farther apart than the band is deep, and centres them in what is left", () => {
    // 600 px apart in a band 257 px deep once the marks have room: a scale of 257 / 600.
    const { scale, dy } = frameShift([{ x: 200, y: 100 }, { x: 220, y: 700 }], band);
    expect(scale).toBeCloseTo(257 / 600, 6);
    // Scaled about their middle (y 400), the pair spans 271.5 to 528.5; the inner band is 369 to 626.
    expect(dy).toBeCloseTo(369 - (400 - (257 / 2)), 6);
  });

  it("never asks to magnify", () => {
    expect(frameShift([{ x: 200, y: 450 }, { x: 201, y: 452 }], band).scale).toBe(1);
  });
});
