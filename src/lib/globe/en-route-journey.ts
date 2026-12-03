import { toLocal, turn, wrap360 } from "../geo";
import type { JourneyStage } from "../journey-follow";
import type { CameraMode } from "../scene/cameras";
import type { Lens } from "./camera";
import { type AircraftPose, blendPadding, type EnRouteCamera, type EnRoutePlacement, type EnRouteShot, eyeOf, type Insets, sightPlacement } from "./en-route";
import type { Band } from "./handover";

/**
 * How the En-route view joins the Journey (CONTEXT.md): when its chosen 3D camera has the World map, how it
 * gives way to the Handover at both ends, and when it gives up and returns to Map. Pure, so each rule is
 * tested on its own; the map (globe-map.ts) and the page (atc-app.tsx) only carry them out.
 */

/**
 * How much of the chosen 3D camera the view is to take (0 or 1), by the distance of the Journey's own Map
 * shot (the camera the Handover reads): all of it until that shot is inside the Handover `band`'s inner edge,
 * where the Diorama covers the map, and none of it there. A flight minutes from landing is still in the band's
 * outer stretch, the Diorama only fading in; a 3D camera picked then is the view, not the flat map. So leaving
 * the origin the 3D camera takes over once the flight is out of the Diorama, and arriving it holds until the
 * Diorama would cover the map, then eases into the Journey's own shot as the Handover takes the flight. With
 * no band (no Diorama at this end) it is all 3D. It is the target ShareEase moves the share toward, at an even
 * pace in time, so the step never steps the camera; the view then takes shareBlend of that share.
 */
export function enRouteShare(distanceM: number, band: Band | null): number {
  if (!band) return 1;
  return distanceM > band.near ? 1 : 0;
}

/**
 * The band a 3D camera gives way in at this Diorama (enRouteShare's), or null for none: the Diorama's own
 * `band` where it is at an end of the journey (`atEnd`), the journey's shot over its field (`overField`), and
 * it can take the flight (`takes`: a destination's only once its feed has the flight, else its Diorama stays
 * half over the map and never covers it). Anywhere else the 3D camera holds.
 */
export function handoverBand(band: Band, at: { atEnd: boolean; overField: boolean; takes: boolean }): Band | null {
  return at.atEnd && at.overField && at.takes ? band : null;
}

/**
 * How far the view is into the 3D camera for a share (0 to 1): the share smoothed at both ends. The share is
 * moved at an even pace in time (ShareEase), and this is the one
 * smoothing on top, in both places the view reads it (the camera's blendPlacement and the Handover's
 * crossfade, both through EnRouteController.blend).
 */
export const shareBlend = (share: number): number => share * share * (3 - 2 * share);

/**
 * The camera the World map shows for the one chosen on the Journey card: a 3D camera chosen while the flight
 * is still in its origin's Diorama is held there and takes over once the map has the flight; once the
 * destination's Diorama has it, the map under it is flat again.
 */
export const mapCamera = (stage: JourneyStage, chosen: EnRouteCamera): EnRouteCamera => (stage === "map" ? chosen : "map");

/** The camera the destination's Diorama opens in when the Handover gives it the flight: Approach when it offers one for the flight (cameraModes), else Orbit. */
export const arrivalCamera = (available: readonly CameraMode[]): CameraMode => (available.includes("approach") ? "approach" : "orbit");

/** Whether the Journey card offers the cameras: from the origin's Diorama (a pick there waits for the map) until the destination's has the flight. */
export const enRouteOffered = (stage: JourneyStage): boolean => stage === "origin" || stage === "map";

/** How long the share takes to go all the way between flat and 3D, seconds: at an even pace, then smoothed by shareBlend. */
export const SHARE_EASE_S = 1.2;
/**
 * A return to Map the frames have not finished by this long after it began, seconds, is finished at once by a
 * timer (globe-map.ts): a device drawing a frame every few seconds still lands on Map in about this time.
 */
export const RETURN_TO_MAP_S = 1.6;

/**
 * The share of the 3D camera the view takes, moved toward its target at an even pace (all the way in
 * SHARE_EASE_S of real time, however far apart the frames), so a target that steps (a camera picked, the
 * Handover band changing with the airport, a fallback) never steps the camera on a device that keeps up, and
 * arrives exactly. Only the time a page was hidden (resume) is not counted: its first frame back does not move.
 */
export class ShareEase {
  private value = 0;
  /** When it last stepped (ms); null before its first step. */
  private at: number | null = null;
  private resumed = false;

  /** `from`: the share its first step starts at (the view as it is: flat after a drop); with none, its first target. */
  constructor(private readonly from: number | null = null) {}

  /** The share at `now` (ms), moved toward `target`; the first step starts at `from`, else at the target. */
  step(target: number, now: number): number {
    const skip = this.resumed;
    this.resumed = false;
    if (this.at === null) {
      this.value = this.from ?? target;
      this.at = now;
      return this.value;
    }
    const dt = skip ? 0 : Math.max(0, (now - this.at) / 1000);
    this.at = now;
    const room = dt / SHARE_EASE_S;
    this.value = target > this.value ? Math.min(target, this.value + room) : Math.max(target, this.value - room);
    return this.value;
  }

  /** The page is shown again after being hidden: the time it drew nothing is not counted, so the next step eases from where it was. */
  resume(): void {
    this.resumed = true;
  }
}

/** A 3D camera that draws fewer frames a second than this ... */
export const SLOW_FPS = 20;
/** ... for this many seconds running goes back to Map. */
export const SLOW_FOR_S = 3;
/** The frame rate is counted over the last this many ms. */
const RATE_WINDOW_MS = 1000;

/**
 * Watches the frame rate while a 3D camera is on: it calls for Map once the frames drawn over the last
 * second have stayed under SLOW_FPS for SLOW_FOR_S, so a short stutter (the terrain loading, one long stall)
 * is forgiven, while a device drawing a frame every few seconds still gives way. A gap between frames is
 * never taken as a pause by its length alone: the page resets the watch when it is shown again after being
 * hidden, so a hidden tab's pause counts as nothing.
 */
export class FrameWatch {
  private frames: number[] = [];
  /** When the watch started (its first frame), ms; null before. */
  private started: number | null = null;
  private lowSince: number | null = null;

  /**
   * A frame drawn at `now` (ms); true when the 3D camera should give way to Map. `autoMayStepDown` while the graphics'
   * Auto can still step down a tier (GraphicsControl.canStepDown): the slow time is counted only from when it
   * cannot, so a lower tier gets its chance to keep the camera up before the camera is dropped.
   */
  frame(now: number, autoMayStepDown = false): boolean {
    this.started ??= now;
    this.frames.push(now);
    while (this.frames[0] <= now - RATE_WINDOW_MS) this.frames.shift();
    // Judged only once a whole window has been watched.
    if (now - this.started < RATE_WINDOW_MS) return false;
    const fps = (this.frames.length * 1000) / RATE_WINDOW_MS;
    if (fps >= SLOW_FPS || autoMayStepDown) {
      this.lowSince = null;
      return false;
    }
    this.lowSince ??= now;
    return now - this.lowSince >= SLOW_FOR_S * 1000;
  }

  /** Starts over (a camera or theme switch, the page shown again after being hidden). */
  reset(): void {
    this.frames = [];
    this.lowSince = null;
    this.started = null;
  }
}

/** Why a 3D camera gave way to Map: its WebGL failed, or it was too slow. */
export type FallbackCause = "webgl" | "slow";

/**
 * The short notice the Journey card shows when a 3D camera gives way to Map by itself: its WebGL (the
 * terrain, the aircraft's layer or its module) failed, or its frame rate stayed low (FrameWatch).
 */
export const FALLBACK_NOTICE: Record<FallbackCause, string> = {
  webgl: "The 3D cameras are not available on this device, so you are back on Map.",
  slow: "The 3D cameras could not keep up on this device, so you are back on Map.",
};

/**
 * The camera `share` of the way from the flat Map shot `flat` to the 3D camera's placement `threeD`: the
 * distance closed evenly in scale, the bearing turned the short way round, the tilt between the two, and the
 * point looked at (and its height) moved as the distance closes: what is left of its way is what is left of
 * the distance's. Moved by the share while the distance closes in log (#28), it lagged: from the flat shot at
 * FL390 halfway through the share the camera stood 2% of the way out from the aircraft while still looking at
 * a point half its 12 km height below it, and on a phone the aircraft went off the side of the screen for
 * about 0.4 s. This way the aircraft's offset from the point looked at, over the distance, only shrinks. With
 * no change of distance to go by, the point moves by the share.
 */
export function blendPlacement(flat: EnRoutePlacement, threeD: EnRoutePlacement, share: number): EnRoutePlacement {
  if (share <= 0) return flat;
  if (share >= 1) return threeD;
  const mix = (a: number, b: number) => a + (b - a) * share;
  const distanceM = flat.distanceM * (threeD.distanceM / flat.distanceM) ** share;
  const closing = flat.distanceM - threeD.distanceM;
  // What is left of the point's way: the share of the distance still to close (1 - share with none to close).
  const left = Math.abs(closing) > 1e-6 * Math.max(flat.distanceM, threeD.distanceM) ? (distanceM - threeD.distanceM) / closing : 1 - share;
  const toward = (a: number, b: number) => b + (a - b) * left;
  return {
    center: { latitude: toward(flat.center.latitude, threeD.center.latitude), longitude: toward(flat.center.longitude, threeD.center.longitude) },
    elevationM: toward(flat.elevationM, threeD.elevationM),
    distanceM,
    bearingDeg: wrap360(flat.bearingDeg + turn(flat.bearingDeg, threeD.bearingDeg) * share),
    pitchDeg: mix(flat.pitchDeg, threeD.pitchDeg),
  };
}

/** What the En-route view places on the map for one frame (enRouteFrame). */
export interface EnRouteFrame {
  /** The camera blended between the flat shot and the 3D framing, centred on what it looks at: another 3D camera eases in from it. */
  eased: EnRoutePlacement;
  /** The same eye and look with the map's centre out along the line of sight (sightPlacement): what the map is handed. */
  placed: EnRouteShot;
  /** The map's padding: its own eased into the band's by the same share. */
  padding: Insets;
}

/**
 * One frame of the En-route view (EnRouteController.steer, pure): the 3D camera's eased framing `framed` blended
 * into the journey's flat shot `flat` by `blend` (the share, smoothed by shareBlend), its centre moved out along
 * the line of sight over `groundM` without the near plane clipping the nearest thing drawn (the aircraft at
 * `aircraft`, when `drawsModel`, or the ground under the eye), and the padding eased from the map's `own` into
 * the band's (`band`, null for none) by the same blend.
 */
export function enRouteFrame({ flat, framed, blend, aircraft, drawsModel, groundM, lens, own, band }: { flat: EnRoutePlacement; framed: EnRoutePlacement; blend: number; aircraft: Pick<AircraftPose, "latitude" | "longitude" | "altitudeM">; drawsModel: boolean; groundM: number; lens: Lens; own: Insets; band: Insets | null }): EnRouteFrame {
  const eased = blendPlacement(flat, framed, blend);
  const eye = eyeOf(eased);
  const overGround = eye.altitudeM - groundM;
  const [east, north] = toLocal(eye, aircraft.latitude, aircraft.longitude);
  const toModel = Math.hypot(east, north, aircraft.altitudeM - eye.altitudeM);
  const nearestM = drawsModel ? Math.min(toModel, overGround) : overGround;
  const placed = sightPlacement({ ...eased, eye }, { groundM, nearestM, fovDeg: lens.fovDeg });
  return { eased, placed, padding: band ? blendPadding(own, band, blend) : own };
}
