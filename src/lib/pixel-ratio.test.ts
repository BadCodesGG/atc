import { describe, expect, it } from "vitest";
import { drawnPixelRatio } from "./pixel-ratio";

describe("drawnPixelRatio", () => {
  it("is the screen's own up to 2x, and 2x from there", () => {
    expect([0.8, 1, 1.5, 2, 2.625, 3].map(drawnPixelRatio)).toEqual([0.8, 1, 1.5, 2, 2, 2]);
  });
});
