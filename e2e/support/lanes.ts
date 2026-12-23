/**
 * The lanes' Chrome flags and what a spec may ask of its lane. Read by playwright.config.ts and the fixtures.
 */

/** Software WebGL (ANGLE on SwiftShader), as every scripts/smoke*.mjs runs: deterministic, slow, never the globe. */
export const SWIFTSHADER_ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];

/** This PC's own GPU, headed: the globe, real frame rates, the slow-frame fallback as a reader meets it. Muted, as headless Chrome is. */
export const GPU_ARGS = ["--ignore-gpu-blocklist", "--enable-gpu", "--mute-audio"];

export type Lane = "sw" | "gpu" | "live" | "gpu-live";

/** The lane a project name is (a project the config does not name is treated as sw). */
export const laneOf = (project: string): Lane => (project === "gpu" || project === "live" || project === "gpu-live" ? project : "sw");

/** Whether the lane draws on this PC's GPU (gpu, gpu-live). */
export const onGpu = (lane: Lane): boolean => lane === "gpu" || lane === "gpu-live";

/** Whether the lane reads the real feed, with no fixture and no stubbed weather (live, gpu-live). */
export const onLiveFeed = (lane: Lane): boolean => lane === "live" || lane === "gpu-live";

/**
 * Whether a page in this lane opens with `fps=hold`, which keeps a 3D camera from falling back to Map on a
 * low frame rate (and holds the graphics tier, as any `fixture=` does). SwiftShader draws a 3D camera at a few
 * frames a second, so on sw a 3D camera needs it to stay up at all; on gpu it is never added, so the fallback
 * runs as a reader meets it, as on gpu-live (a spec that wants the fallback on sw drives it with throttleFrames instead).
 */
export const holdsFrames = (lane: Lane): boolean => !onGpu(lane);

/** A WebGL renderer string that is software: what the gpu lane refuses to run on. */
export const SOFTWARE_RENDERER = /swiftshader|llvmpipe|softpipe|software|basic render driver|microsoft basic/i;
