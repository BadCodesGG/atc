import { describe, expect, it } from "vitest";
import { multiply, rgb, rgba } from "./gl";

describe("multiply", () => {
  it("is a * b for 4x4 matrices in column-major order", () => {
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    // A translation by (1, 2, 3), then a scale by 2.
    const move = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 2, 3, 1];
    const scale = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1];
    expect(multiply(identity, move)).toEqual(move);
    expect(multiply(scale, move)).toEqual([2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 2, 4, 6, 1]);
    expect(multiply(move, scale)).toEqual([2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 1, 2, 3, 1]);
  });
});

describe("rgba", () => {
  it("reads a hex colour or an rgba() one, the halo of Satellite", () => {
    expect(rgba("#ff8000")).toEqual([1, 128 / 255, 0, 1]);
    expect(rgba("rgba(0,0,0,0.55)")).toEqual([0, 0, 0, 0.55]);
    expect(rgba("rgb(255, 0, 0)")).toEqual([1, 0, 0, 1]);
  });

  it("gives the colour alone for what has no alpha", () => {
    expect(rgb("#eeeeea")).toEqual([0xee / 255, 0xee / 255, 0xea / 255]);
  });
});
