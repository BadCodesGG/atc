import { expect, type Locator, type Page, test } from "@playwright/test";
import { type AppPage, poll } from "../support/app";
import { type CameraState, cameraState, type MapState } from "../support/fiber";

/** What the live feed's follow specs (follow.spec.ts, atl-arrival.spec.ts) share: every En-route camera ridden and judged, and the console's rule. */

/** The share of the map canvas's pixels unlike its commonest colour that a drawn picture has (map-first.spec.ts). */
export const DRAWN = 0.05;

/** How far apart two bearings are, degrees (0 to 180). */
export const turned = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

/**
 * The cameras in the order they are pressed, and what is each one's alone (src/lib/globe/en-route.ts): Chase looks
 * 15 degrees down along the track; Cockpit looks ahead from the nose, with no model drawn; Side looks level across the
 * track; Top looks straight down.
 */
const CAMERAS = [
  { id: "chase", label: "Chase", tilted: true, framed: (s: CameraState) => Math.abs(s.pitch - 75) < 4 && s.modelPosed === true },
  { id: "cockpit", label: "Cockpit", tilted: true, framed: (s: CameraState) => s.pitch > 80 && s.modelPosed === false },
  { id: "side", label: "Side", tilted: true, framed: (s: CameraState, before: CameraState | null) => Math.abs(s.pitch - 90) < 4 && s.modelPosed === true && !!before && turned(s.bearing, before.bearing) > 45 },
  { id: "top", label: "Top", tilted: false, framed: (s: CameraState) => s.pitch < 5 && s.modelPosed === true },
];

/**
 * Presses Chase, Cockpit, Side and Top on the Journey card and proves each switched the view: the camera on with terrain
 * and the aircraft's layer at the whole share, its button pressed, the view settled in that camera's own framing (so one
 * that left the camera before it in place is red, not only one that left the flat shot), a picture drawn, and the map's
 * camera moved off `flat`. Gives the map's state in each.
 */
export async function rideEveryCamera(app: AppPage, canvas: Locator, flat: MapState, timeout: number): Promise<MapState[]> {
  const states: MapState[] = [];
  let before: CameraState | null = null;
  for (const camera of CAMERAS) {
    const button = app.enRouteCameras.getByRole("button", { name: camera.label, exact: true });
    await button.click();
    const on = await app.waitForMapState((s) => s.camera === camera.id && s.source === "raster-dem" && s.terrain && s.layer === "custom" && s.share > 0.99 && (!camera.tilted || s.pitch > 60), {
      timeout,
      what: `${camera.label} to switch the view: terrain, the aircraft's layer, the whole share${camera.tilted ? ", tilted past 60 degrees" : ""}`,
    });
    states.push(on);
    await expect(button, `${camera.label} is pressed on the Journey card`).toHaveAttribute("aria-pressed", "true");
    const last = before as CameraState | null;
    // Settled: in the framing on two reads running, the view turning under a degree between them (the ease is over).
    let read: CameraState | null = null;
    const { now: shot } = await poll(
      async () => {
        const earlier = read;
        read = await cameraState(app.page);
        return { earlier, now: read };
      },
      ({ earlier, now }) => !!earlier && !!now && now.camera === camera.id && camera.framed(earlier, last) && camera.framed(now, last) && Math.abs(now.pitch - earlier.pitch) < 1 && turned(now.bearing, earlier.bearing) < 1,
      { timeout: 30_000, what: `${camera.label}'s own framing (the camera before it: ${JSON.stringify(last && { bearing: last.bearing, pitch: last.pitch })})` },
    );
    test.info().annotations.push({ type: camera.label, description: JSON.stringify({ airport: on.airport, stage: on.stage, shotDistance: on.shotDistance, share: on.share, pitch: shot?.pitch, bearing: shot?.bearing, modelPosed: shot?.modelPosed }) });
    before = shot;
    await expect.poll(() => app.detail(canvas), { timeout, intervals: [1_000], message: `${camera.label} draws a picture, not a flat fill` }).toBeGreaterThan(DRAWN);
    // Moved off the flat shot: tilted, turned or closer in (Top looks straight down, track up).
    const moved = { pitch: Math.round(Math.abs(on.pitch - flat.pitch)), bearing: Math.round(turned(on.bearing, flat.bearing)), zoom: Number(Math.abs(on.zoom - flat.zoom).toFixed(2)) };
    expect.soft({ moved: moved.pitch > 5 || moved.bearing > 5 || moved.zoom > 0.5, ...moved }, `${camera.label} moves the map's camera off the flat Map shot`).toMatchObject({ moved: true });
  }
  return states;
}

/**
 * The addresses the page asked for that answered 404, but for a flight lookup that finds nothing airborne
 * (`/api/flight/<callsign>`, a normal answer); the list fills as they come.
 */
export function watchMissing(page: Page): string[] {
  const missing: string[] = [];
  page.on("response", (r) => {
    if (r.status() === 404 && !new URL(r.url()).pathname.startsWith("/api/flight/")) missing.push(r.url());
  });
  return missing;
}

/**
 * The console's errors and the uncaught ones. Chrome logs each 404 as a failed load without saying whose: those are
 * left out here and judged by address (watchMissing).
 */
export const errorsOf = (problems: string[]): string[] =>
  problems.filter((p) => (p.startsWith("error:") && !/Failed to load resource: the server responded with a status of 404/.test(p)) || p.startsWith("pageerror:"));
