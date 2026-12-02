import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

/** The request for `hex` as the path spells it (Next decodes the segment it hands over as a param). */
const call = (hex: string, query = "") => GET(new Request(`http://localhost/api/photo/${hex}${query}`), { params: Promise.resolve({ hex: decodeURIComponent(hex) }) } as Parameters<typeof GET>[1]);

const HIT = {
  photos: [
    {
      id: "1745410",
      thumbnail_large: { src: "https://t.plnspttrs.net/33043/1745410_280.jpg", size: { width: 420, height: 280 } },
      link: "https://www.planespotters.net/photo/1745410/n160an?utm_source=api",
      photographer: "Jan Seler",
    },
  ],
};

afterEach(() => vi.unstubAllGlobals());

describe("GET /api/photo/[hex]", () => {
  it("answers 400 for anything but six hex digits, without asking Planespotters", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const bad of ["..%2Fsecrets", "abc", "~a1b2c", "a1b2c3d4", "a1b2c3/..", "zzzzzz", "%E2%80%94"]) {
      const res = await call(bad);
      expect(res.status, bad).toBe(400);
      expect(res.headers.get("Cache-Control"), bad).toBe("no-store");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("redirects every other spelling to the lower-case address, without asking Planespotters", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const spelling of ["ABCDEF", "%41bcdef"]) {
      const res = await call(spelling);
      expect(res.status, spelling).toBe(308);
      expect(res.headers.get("Location"), spelling).toBe("/api/photo/abcdef");
    }
    expect((await call("abcdef", "?x=1")).headers.get("Location")).toBe("/api/photo/abcdef");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers the photo's five fields, asked from the server with a User-Agent that has a contact URL, cached for hours", async () => {
    const fetchMock = vi.fn(async () => Response.json(HIT));
    vi.stubGlobal("fetch", fetchMock);
    const res = await call("a0f1bb");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=3600, s-maxage=21600, stale-while-revalidate=3600");
    expect(await res.json()).toEqual({ photo: { src: "https://t.plnspttrs.net/33043/1745410_280.jpg", width: 420, height: 280, link: "https://www.planespotters.net/photo/1745410/n160an?utm_source=api", photographer: "Jan Seler" } });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.planespotters.net/pub/photos/hex/a0f1bb");
    expect(new Headers(init.headers).get("User-Agent")).toMatch(/\(\+https:\/\/atc\.badcodes\.dev\)/);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("answers no photo, cached as long, for an aircraft Planespotters has none of", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ photos: [] })));
    const res = await call("a0f1bc");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ photo: null });
    expect(res.headers.get("Cache-Control")).toContain("s-maxage=21600");
  });

  it("answers unavailable, held only a minute, when Planespotters refuses or fails: a 200, so the page logs no error", async () => {
    for (const [hex, upstream] of [
      ["a0f1bd", async () => new Response('{"error":"nope"}', { status: 403 })],
      ["a0f1be", async () => new Response("down", { status: 503 })],
      ["a0f1bf", async () => new Response("<html>", { status: 200 })],
      ["a0f1c0", async () => Promise.reject(new TypeError("fetch failed"))],
    ] as const) {
      vi.stubGlobal("fetch", vi.fn(upstream));
      const res = await call(hex);
      expect(res.status, hex).toBe(200);
      expect(await res.json(), hex).toEqual({ photo: null, unavailable: true });
      expect(res.headers.get("Cache-Control"), hex).toBe("public, s-maxage=60");
    }
  });
});
