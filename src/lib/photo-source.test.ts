import { describe, expect, it } from "vitest";
import { PHOTO_USER_AGENT, PhotoSource } from "./photo-source";

/** Planespotters' answer for a hit, with fields the card does not use. */
const HIT = {
  photos: [
    {
      id: "000001",
      thumbnail: { src: "https://t.plnspttrs.net/33130/b-hoy_t.jpg", size: { width: 200, height: 133 } },
      thumbnail_large: { src: "https://t.plnspttrs.net/33130/b-hoy_280.jpg", size: { width: 420, height: 280 } },
      link: "https://www.planespotters.net/photo/000001/b-hoy",
      photographer: "Thomas Noack",
    },
  ],
};

function harness(answer: (url: string) => Promise<unknown> = async () => HIT, { burst = 5, perSecond = 1 } = {}) {
  let clock = 0;
  const asked: string[] = [];
  const source = new PhotoSource(
    (url) => {
      asked.push(url);
      return answer(url);
    },
    { now: () => clock, burst, perSecond },
  );
  return { source, asked, advance: (ms: number) => (clock += ms) };
}

describe("PhotoSource: the server's reads of Planespotters", () => {
  it("answers only the five fields the card shows, asking the API by hex", async () => {
    const { source, asked } = harness();
    expect(await source.read("a1b2c3")).toEqual({
      kind: "answer",
      photo: { src: "https://t.plnspttrs.net/33130/b-hoy_280.jpg", width: 420, height: 280, link: "https://www.planespotters.net/photo/000001/b-hoy", photographer: "Thomas Noack" },
    });
    expect(asked).toEqual(["https://api.planespotters.net/pub/photos/hex/a1b2c3"]);
  });

  it("answers no photo for an aircraft that has none, or one it may not show", async () => {
    const { source } = harness(async () => ({ photos: [] }));
    expect(await source.read("a1b2c3")).toEqual({ kind: "answer", photo: null });
  });

  it("asks once per aircraft however many readers ask, and shares a request in flight", async () => {
    const { source, asked } = harness();
    await Promise.all([source.read("a1b2c3"), source.read("a1b2c3")]);
    await source.read("a1b2c3");
    expect(asked).toHaveLength(1);
  });

  it("says unavailable when the API fails or refuses, and asks again only after five minutes", async () => {
    let fail = true;
    const { source, asked, advance } = harness(async () => {
      if (fail) throw new Error("403");
      return HIT;
    });
    expect(await source.read("a1b2c3")).toEqual({ kind: "unavailable" });
    advance(60_000);
    expect(await source.read("a1b2c3")).toEqual({ kind: "unavailable" });
    expect(asked).toHaveLength(1);
    fail = false;
    advance(5 * 60_000);
    expect((await source.read("a1b2c3")).kind).toBe("answer");
  });

  it("caps the new aircraft it asks about: past the burst it says busy and asks nothing, and earns requests back", async () => {
    const { source, asked, advance } = harness(undefined, { burst: 3, perSecond: 1 });
    for (const hex of ["a00001", "a00002", "a00003"]) expect((await source.read(hex)).kind).toBe("answer");
    expect(await source.read("a00004")).toEqual({ kind: "busy", retryAfterS: 1 });
    expect(asked).toHaveLength(3);
    // An aircraft already held still answers from memory.
    expect((await source.read("a00001")).kind).toBe("answer");
    advance(1_000);
    expect((await source.read("a00004")).kind).toBe("answer");
    expect(asked).toHaveLength(4);
  });

  it("names itself with a contact URL, as the API asks of a server", () => {
    expect(PHOTO_USER_AGENT).toMatch(/^atc\/\S+ \(\+https:\/\/atc\.badcodes\.dev\)$/);
  });
});
