import type { APIRequestContext, APIResponse } from "@playwright/test";
import { expect, test } from "../support/test";

/**
 * The routes, ported from scripts/smoke.mjs (as it was at ee508ba) lines 136-145: the page, the traffic and status reads, and the input
 * checks the API makes before it asks an upstream. Each smoke check keeps its name, as the message of an
 * expect.soft. The traffic and status reads hit the live upstreams (rate limited): a non-200 is tried again,
 * 4 tries 5 s apart, as the smoke's fetchOk. They run on sw (untagged) and on the live lane (`@live`), from one
 * function; the input checks (400, 404) and the page's own answer run on sw.
 */

/** The upstreams are live and rate limited, so a 502 is retried a few times before it counts (smoke.mjs fetchOk, at ee508ba). */
async function fetchOk(request: APIRequestContext, url: string, tries = 4): Promise<APIResponse> {
  let res: APIResponse | null = null;
  for (let i = 0; i < tries; i++) {
    res = await request.get(url);
    if (res.status() === 200) return res;
    await new Promise((r) => setTimeout(r, 5_000));
  }
  return res!;
}

test.describe("the routes", () => {
  test("the page answers, and the API refuses what it cannot serve", async ({ request }) => {
    expect.soft((await request.get("/")).status(), "page answers 200").toBe(200);
    expect.soft((await request.get("/api/traffic/lhr")).status(), "/api/traffic for an unlisted airport is a 404").toBe(404);
    const name = "/api/hex for anything but six hex digits is a 400, before adsb.lol is asked";
    expect.soft((await request.get("/api/hex/a1b2c3d4")).status(), `${name} (a1b2c3d4)`).toBe(400);
    expect.soft((await request.get("/api/hex/~a1b2c")).status(), `${name} (~a1b2c)`).toBe(400);
  });
});

/** The two reads of the live upstreams, as a test in the describe it is called from. */
function liveReads(): void {
  test("traffic and status answer 200 with their maps", async ({ request }) => {
    test.setTimeout(300_000);
    const traffic = await fetchOk(request, "/api/traffic/atl");
    const trafficName = "/api/traffic/atl answers 200 with aircraft and a routes map";
    expect.soft(traffic.status(), trafficName).toBe(200);
    const trafficBody = traffic.status() === 200 ? await traffic.json() : null;
    expect.soft(Array.isArray(trafficBody?.aircraft), `${trafficName}: aircraft is a list`).toBe(true);
    expect.soft(typeof trafficBody?.routes, `${trafficName}: routes is a map`).toBe("object");
    expect.soft(trafficBody?.routes, `${trafficName}: routes is a map`).not.toBeNull();

    const status = await fetchOk(request, "/api/status");
    const statusName = "/api/status answers 200 with an airports map";
    expect.soft(status.status(), statusName).toBe(200);
    const statusBody = status.status() === 200 ? await status.json() : null;
    expect.soft(typeof statusBody?.airports, `${statusName}: airports is a map`).toBe("object");
    expect.soft(statusBody?.airports, `${statusName}: airports is a map`).not.toBeNull();
  });
}

test.describe("the live reads", () => {
  liveReads();
});

test.describe("the live reads @live", () => {
  liveReads();
});
