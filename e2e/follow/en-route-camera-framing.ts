import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { cameraState, type CameraState } from "../support/fiber";

/**
 * How each En-route camera frames a followed aircraft, and the check that it does: shared by the cameras spec (the
 * smoke-en-route-cameras port) and the camera matrix (every camera through every phase and entry).
 */

export type Camera = "map" | "chase" | "cockpit" | "side" | "top";
export const CAMERAS: readonly Camera[] = ["map", "chase", "cockpit", "side", "top"];
export const LABEL: Record<Camera, string> = { map: "Map", chase: "Chase", cockpit: "Cockpit", side: "Side", top: "Top" };
export const KEY: Record<Camera, string> = { map: "1", chase: "2", cockpit: "3", side: "4", top: "5" };

/**
 * What each 3D camera's map camera should be for an aircraft on `track` climbing at `climbDeg`: bearing and pitch.
 *   Chase   bearing track, pitch 75 (15 degrees down at it)
 *   Cockpit bearing track, pitch 90 plus the climb angle, the camera looking ahead of the aircraft, no model drawn
 *   Side    bearing track + 90 (from the left of the track, looking across at it), pitch 90 (level, at wing height)
 *   Top     bearing track, pitch 0
 */
export function framing(camera: Exclude<Camera, "map">, track: number, climbDeg: number): { bearing: number; pitch: number } {
  if (camera === "chase") return { bearing: track, pitch: 75 };
  if (camera === "cockpit") return { bearing: track, pitch: 90 + climbDeg };
  if (camera === "side") return { bearing: (track + 90) % 360, pitch: 90 };
  return { bearing: track, pitch: 0 };
}

/** The climb angle, degrees, of a climb at `fpm` at `kt` over the ground. */
export const climbAngle = (fpm: number, kt: number): number => (Math.atan2((fpm * 0.3048) / 60, (kt * 1852) / 3600) * 180) / Math.PI;

/** The signed difference between two bearings, -180 to 180. */
export const turn = (a: number, b: number): number => ((((b - a) % 360) + 540) % 360) - 180;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Waits for `camera` to be on (its button pressed) and settled on its framing, then checks it, softly, each check
 * named with `how` (the entry: "button", "key 2", "resume"). For the westbound aircraft: the framing against the
 * track, the tilt limit (110 in a 3D camera, 78 on Map), the model drawn (none in Cockpit, which looks ahead of the
 * aircraft along the track), the haze (Cockpit, Side) and the address's pitch (at most 78: the journey's flat shot,
 * which a reload opens on). Returns the settled state.
 */
export async function expectFramed(page: Page, camera: Camera, how: string, { track = 270, climbDeg = climbAngle(800, 420) }: { track?: number; climbDeg?: number } = {}): Promise<CameraState> {
  const read = () => cameraState(page) as Promise<CameraState>;
  const end = Date.now() + 10_000;
  let s = await read();
  while (!(s && s.camera === camera && s.pressed === LABEL[camera]) && Date.now() < end) {
    await sleep(250);
    s = await read();
  }
  const on = !!s && s.camera === camera && s.pressed === LABEL[camera];
  if (camera === "map") {
    const flatEnd = Date.now() + 10_000;
    while (!(s && !s.terrain && s.layer === null) && Date.now() < flatEnd) {
      await sleep(250);
      s = await read();
    }
    expect.soft({ on, terrain: s.terrain, layer: s.layer, maxPitch: s.maxPitch, pitchFlat: s.pitch <= 60 }, `cameras (${how}): Map is back, flat, the terrain and the model's layer gone, the tilt limit 78 again`).toEqual({ on: true, terrain: false, layer: null, maxPitch: 78, pitchFlat: true });
    return s;
  }
  // The rig eases in over a second or two; software WebGL draws a few frames a second, so wait for it to settle.
  const want = framing(camera, track, climbDeg);
  const off = (x: CameraState) => ({ bearingOff: Math.abs(turn(want.bearing, x.bearing)), pitchOff: Math.abs(x.pitch - want.pitch) });
  for (let i = 0; i < 60 && s?.camera === camera && (off(s).bearingOff >= 3 || off(s).pitchOff >= 1.5); i++) {
    await sleep(500);
    s = await read();
  }
  await sleep(1_000);
  s = await read();
  const { bearingOff, pitchOff } = off(s);
  expect.soft({ on, terrain: s.terrain, layer: s.layer, maxPitch: s.maxPitch }, `cameras (${how}): ${LABEL[camera]} is on, its button pressed, with terrain, the tilt limit 110`).toEqual({ on: true, terrain: true, layer: "custom", maxPitch: 110 });
  expect.soft(bearingOff, `cameras (${how}): ${LABEL[camera]} frames the track: bearing ${want.bearing} (read ${s.bearing.toFixed(1)})`).toBeLessThan(3);
  expect.soft(pitchOff, `cameras (${how}): ${LABEL[camera]} frames the track: pitch ${want.pitch.toFixed(1)} (read ${s.pitch.toFixed(1)})`).toBeLessThan(1.5);
  if (camera === "cockpit") {
    // The point the cockpit looks at is ahead of the aircraft along its track, and the model it sits in is not drawn.
    const t = (track * Math.PI) / 180;
    const ahead = !!s.aircraft && (s.centre[0] - s.aircraft[0]) * Math.sin(t) + (s.centre[1] - s.aircraft[1]) * Math.cos(t) > 0;
    expect.soft({ ahead, modelPosed: s.modelPosed }, `cameras (${how}): Cockpit looks ahead of the aircraft along its track, and does not draw its model`).toEqual({ ahead: true, modelPosed: false });
    if (track === 270) expect.soft(Math.abs(s.centre[1] - (s.aircraft?.[1] ?? Infinity)), `cameras (${how}): Cockpit looks straight along the westbound track`).toBeLessThan(0.01);
  } else {
    expect.soft(s.modelPosed, `cameras (${how}): ${LABEL[camera]} draws the aircraft's model`).toBe(true);
  }
  if (camera === "cockpit" || camera === "side") expect.soft(s.haze ?? 0, `cameras (${how}): ${LABEL[camera]} hazes the far ground to the horizon`).toBeGreaterThan(0);
  // Not the 3D view past level, which the map refuses on a reload and opens on the world instead.
  expect.soft(Number.isFinite(s.hashPitch) && s.hashPitch <= 78, `cameras (${how}): the address carries the journey's flat shot in ${LABEL[camera]} (pitch at most 78, read ${s.hashPitch}), which a reload opens on`).toBe(true);
  return s;
}
