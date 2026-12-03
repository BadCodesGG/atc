import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { AIRPORTS } from "../../src/lib/airports";
import { toGeo } from "../../src/lib/geo";
import { expect, test } from "../support/test";

/**
 * Ported from scripts/smoke-procedures.mjs: the published approach and climb-out paths (src/data/procedures, from
 * the FAA's CIFP) the selected flight's card cites. On the frozen fixture at ATL, and at ORD and HNL (no recorded
 * fixture) on one stubbed aircraft each. Same checks, same regexes; each is its own test now.
 */

const ROOT = path.join(__dirname, "..", "..");

/**
 * One stubbed aircraft at `code` on runway end `ref` (the map's zero-padded ref): lined up on it, or 6 km out on
 * its final at three degrees. The page's live traffic request answers with it alone.
 */
async function stubOne(page: Page, code: string, ref: string, kind: "departure" | "arrival"): Promise<void> {
  const airport = AIRPORTS.find((a) => a.code === code)!;
  const map = JSON.parse(fs.readFileSync(path.join(ROOT, "src/data/airports", `${code}.json`), "utf8")) as { runways: { ends: { ref: string; x: number; y: number }[] }[] };
  const runway = map.runways.find((r) => r.ends.length === 2 && r.ends.some((e) => e.ref === ref))!;
  const [a, b] = runway.ends[0].ref === ref ? runway.ends : [...runway.ends].reverse();
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const [ux, uy] = [(b.x - a.x) / len, (b.y - a.y) / len];
  const along = kind === "departure" ? 40 : -6000;
  const [x, y] = [a.x + ux * along, a.y + uy * along];
  const [latitude, longitude] = toGeo(airport, x, y);
  const air = kind === "arrival";
  const plane = {
    id: "5eed01", callsign: "SMK1", registration: null, typeCode: "B738", military: false, category: "A3", latitude, longitude, x, y,
    altitudeFt: air ? airport.elevationFt + 50 + (6000 * Math.tan(Math.PI / 60)) / 0.3048 : 0,
    onGround: !air, groundSpeedKt: air ? 140 : 0, trackDeg: ((Math.atan2(ux, uy) * 180) / Math.PI + 360) % 360, verticalRateFpm: air ? -700 : 0,
    positionAge: 0, source: "adsb_icao", squawk: null,
  };
  await page.route((u) => u.pathname === `/api/traffic/${code}`, (route) => route.fulfill({ json: { airport: code, time: Math.floor(Date.now() / 1000), aircraft: [plane] } }));
}

/** The selected flight's procedure citation, once its card shows `callsign`. */
async function cited(page: Page, callsign: string): Promise<string> {
  const card = page.locator("section[aria-label^='Selected flight']").filter({ visible: true });
  await expect(card.locator("h2")).toHaveText(callsign, { timeout: 60_000 });
  const line = card.locator("[data-procedure]");
  await expect(line).toBeVisible({ timeout: 15_000 });
  return line.innerText();
}

test.describe("the selected flight's published procedure", () => {
  test("an arrival on final cites the approach its path follows, with the CIFP cycle", async ({ app, page }) => {
    // RPA4349 is on final to 8L: its path runs down the ILS.
    await app.open("fixture=1&flight=RPA4349");
    expect(await cited(page, "RPA4349")).toMatch(/^Approach: ILS RWY 8L, from FAA CIFP cycle \d{4}$/);
  });

  test("a departure with a destination cites its likely SID, with the CIFP cycle", async ({ app, page }) => {
    // DAL753 is taxiing out for San Francisco: its climb-out is the SID that leaves toward it, said to be a guess.
    await app.open("fixture=1&flight=DAL753");
    expect(await cited(page, "DAL753")).toMatch(/^Likely climb-out: CUTTN2 departure, from FAA CIFP cycle \d{4}$/);
  });

  test("a departure at an airport with no SID in the file says so (ORD)", async ({ app, page }) => {
    await stubOne(page, "ord", "28R", "departure");
    await app.open("airport=ord&flight=SMK1");
    expect(await cited(page, "SMK1")).toMatch(/^Climb-out: extended centreline, as FAA CIFP cycle \d{4} has no SID for this airport$/);
  });

  test("an arrival to a runway without an ILS cites the RNAV (RNP) approach it follows (HNL 26L)", async ({ app, page }) => {
    await stubOne(page, "hnl", "26L", "arrival");
    await app.open("airport=hnl&flight=SMK1");
    expect(await cited(page, "SMK1")).toMatch(/^Approach: RNAV \(RNP\) RWY 26L, from FAA CIFP cycle \d{4}$/);
  });
});
