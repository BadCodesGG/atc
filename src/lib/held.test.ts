import { describe, expect, it } from "vitest";
import { Held } from "./held";

describe("Held", () => {
  it("works the value out again only once it has been held a second, so the card's line changes at most once a second", () => {
    const held = new Held<string | null>(1000);
    let n = 0;
    const next = () => `line ${++n}`;
    expect(held.get(0, next)).toBe("line 1");
    expect(held.get(400, next)).toBe("line 1");
    expect(held.get(999, next)).toBe("line 1");
    expect(held.get(1000, next)).toBe("line 2");
    expect(held.get(1500, next)).toBe("line 2");
  });
});
