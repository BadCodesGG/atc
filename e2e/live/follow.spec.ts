import { freeStripOf } from "../../scripts/lib/sheet.mjs";
import { AIRPORTS } from "../../src/lib/airports";
import { metresBetween } from "../support/app";
import { cameraState, type DrawnAircraft, drawnAircraft, type MapState, selectOnMap } from "../support/fiber";
import { flatTerrainTiles } from "../support/stubs";
import { expect, test } from "../support/test";

/**
 * Following a real flight on the live feed (no fixture), invariants only: whatever is in the sky, a cruising aircraft
 * picked on the World map and followed shows its Journey card; each En-route camera draws a picture (not a flat fill)
 * and moves the map's camera off the flat shot, its button pressed; back on Map the map is flat again; the World
 * map's clock is the reader's own time and zone; and the console has no error.
 *
 * The map opens over eastern Kentucky, under the jet routes between the Southeast and the Midwest and Northeast, and
 * the aircraft is one cruising more than 150 km from every built airport (mapFollowOrigin's LAND_NEAR_M), so Follow
 * keeps it on the map rather than landing on a Diorama. Not retried (a 502/503 read is asked again instead, test.ts
 * upstreamRetry); a red says which precondition failed.
 */

const VIEW = "#map=7.5/37.3/-83.6";
/** The share of the map canvas's pixels unlike its commonest colour that a drawn picture has (map-first.spec.ts). */
const DRAWN = 0.05;
/** A cruising aircraft: the map's own kind, this high. */
const CRUISE_FT = 20_000;
/** Farther than this from every built airport, Follow stays on the map (src/lib/route-fit.ts LAND_NEAR_M). */
const CLEAR_OF_AIRPORTS_M = 160_000;
/** Kept this far inside the strip of map the Sheet leaves, so the click lands on the map. */
const MARGIN_PX = 60;

const CAMERAS = [
  { id: "chase", label: "Chase", tilted: true },
  { id: "cockpit", label: "Cockpit", tilted: true },
  { id: "side", label: "Side", tilted: true },
  { id: "top", label: "Top", tilted: false },
] as const;

/** The flat map's tilt limit (camera.ts MAX_PITCH). */
const FLAT_MAX_PITCH = 78;

/** How far apart two bearings are, degrees (0 to 180). */
const turned = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

test.describe("following a real flight on the live feed @live", () => {
  // Errors only: a warning on the live feed (a slow tile, a stale answer) is not this spec's to judge.
  test.use({ cleanConsole: false });

  test("a cruising flight followed: the Journey card, every En-route camera drawn and moving the map, back to a flat Map, the reader's clock", async ({ app, page, consoleProblems }) => {
    test.setTimeout(12 * 60_000);
    await flatTerrainTiles(page);
    await app.open("", { hash: VIEW });
    await app.waitForMap();
    const canvas = page.getByRole("region", { name: "World map of live air traffic" }).locator("canvas").first();
    await expect.poll(() => app.detail(canvas), { timeout: 60_000, intervals: [2_000], message: "the base map draws" }).toBeGreaterThan(DRAWN);

    // The clock on the World map: the reader's own local time and zone (owner decision, 2026-12-02; regressions/clock-zone.spec.ts).
    const zone = await page.evaluate(() => new Intl.DateTimeFormat("en-US", { timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? "");
    await expect(app.clock, "the World map's clock is titled the reader's own time, in their zone").toHaveAttribute("title", `Your local time (${zone})`);
    await expect(app.clock, "the clock shows the reader's zone").toContainText(zone);
    const shown = (await app.clock.innerText()).match(/(\d{1,2}):(\d{2})/);
    const local = await page.evaluate(() => [new Date().getHours(), new Date().getMinutes()]);
    // Within two minutes of the page's own clock, on a 12 or 24 hour face (so compared round 12 hours).
    const apart = shown ? ((((Number(shown[1]) * 60 + Number(shown[2]) - (local[0] * 60 + local[1])) % 720) + 720) % 720) : null;
    expect.soft({ shown: shown?.[0] ?? null, local, withinTwoMinutes: apart !== null && (apart <= 2 || apart >= 718) }, "the clock reads the reader's own local time").toMatchObject({ withinTwoMinutes: true });

    // An airborne aircraft at cruise, clear of every built airport, drawn in the strip of map the Sheet leaves.
    const strip = await freeStripOf(page);
    const inStrip = (a: DrawnAircraft) => a.x > strip.left + MARGIN_PX && a.x < strip.right - MARGIN_PX && a.y > strip.top + MARGIN_PX && a.y < strip.bottom - MARGIN_PX;
    const clear = (a: DrawnAircraft) => AIRPORTS.every((p) => metresBetween({ lat: a.at[1], lon: a.at[0] }, { lat: p.latitude, lon: p.longitude }) > CLEAR_OF_AIRPORTS_M);
    const cruising = async () => (await drawnAircraft(page)).filter((a) => a.kind === "cruise" && a.altitude >= CRUISE_FT && !a.muted && inStrip(a) && clear(a));
    await expect.poll(async () => (await cruising()).length, { timeout: 90_000, intervals: [3_000], message: "precondition: a cruising aircraft drawn on the map, clear of every built airport" }).toBeGreaterThan(0);
    const candidates = await cruising();
    let picked: DrawnAircraft | null = null;
    for (const a of candidates.slice(0, 3)) {
      if (await selectOnMap(page, a.id).then(() => true, () => false)) {
        picked = a;
        break;
      }
    }
    expect(picked, `precondition: one of ${candidates.length} cruising aircraft is selected on the map (${JSON.stringify(candidates.slice(0, 3))})`).not.toBeNull();
    await expect(app.selectedCard, "the map's card shows the picked aircraft").toBeVisible({ timeout: 15_000 });

    // Followed: the Journey card, the journey on the map, Map pressed.
    await app.follow();
    await expect(app.journeyCard, "Follow opens the Journey card").toBeVisible({ timeout: 30_000 });
    await expect(app.enRouteCameras, "the Journey card offers the En-route cameras").toBeVisible({ timeout: 30_000 });
    const flat: MapState = await app.waitForMapState((s) => s.stage === "map" && s.camera === "map" && !s.terrain, { timeout: 60_000, what: "precondition: the journey on the map, on Map" });
    await expect(app.enRouteCameras.getByRole("button", { name: "Map", exact: true })).toHaveAttribute("aria-pressed", "true");

    for (const camera of CAMERAS) {
      const button = app.enRouteCameras.getByRole("button", { name: camera.label, exact: true });
      await button.click();
      const on = await app.waitForMapState((s) => s.camera === camera.id && s.terrain && s.layer === "custom" && s.share > 0.99 && (!camera.tilted || s.pitch > 60), {
        timeout: 120_000,
        what: `${camera.label} on: terrain, the aircraft's layer, the whole share${camera.tilted ? ", tilted past 60 degrees" : ""}`,
      });
      await expect.soft(button, `${camera.label} is pressed on the Journey card`).toHaveAttribute("aria-pressed", "true");
      await expect.poll(() => app.detail(canvas), { timeout: 60_000, intervals: [2_000], message: `${camera.label} draws a picture, not a flat fill` }).toBeGreaterThan(DRAWN);
      // Moved off the flat shot: tilted, turned or closer in (Top looks straight down, track up).
      const moved = { pitch: Math.round(Math.abs(on.pitch - flat.pitch)), bearing: Math.round(turned(on.bearing, flat.bearing)), zoom: Number(Math.abs(on.zoom - flat.zoom).toFixed(2)) };
      expect.soft({ moved: moved.pitch > 5 || moved.bearing > 5 || moved.zoom > 0.5, ...moved }, `${camera.label} moves the map's camera off the flat Map shot`).toMatchObject({ moved: true });
      expect.soft(on.stage, `${camera.label}: the journey stays on the map`).toBe("map");
    }

    // Back to Map: flat again, the flat map's tilt limit back.
    await app.enRouteCameras.getByRole("button", { name: "Map", exact: true }).click();
    const back = await app.waitForMapState((s) => s.camera === "map" && !s.terrain && s.layer === null, { timeout: 60_000, what: "Map again: no terrain, no aircraft layer" });
    expect.soft(back.pressed, "Map is pressed again").toBe("Map");
    const cam = await cameraState(page);
    expect.soft(cam && { maxPitch: cam.maxPitch, flat: cam.pitch <= FLAT_MAX_PITCH }, "back on Map the map is flat: the flat map's tilt limit, the camera within it").toEqual({ maxPitch: FLAT_MAX_PITCH, flat: true });
    await expect.poll(() => app.detail(canvas), { timeout: 60_000, intervals: [2_000], message: "back on Map the map draws" }).toBeGreaterThan(DRAWN);

    // A 404 is one of our routes' normal answers (a flight lookup that finds nothing airborne), which Chrome logs as a
    // failed load: let through; any other error, and any uncaught one, fails.
    const errors = consoleProblems.filter((p) => (p.startsWith("error:") && !/Failed to load resource: the server responded with a status of 404/.test(p)) || p.startsWith("pageerror:"));
    expect(errors, "no console error and no uncaught error").toEqual([]);
  });
});
