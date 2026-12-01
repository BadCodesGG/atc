import { TIERS } from "./graphics";

/**
 * The pixel ratio to draw at on a screen of `devicePixelRatio`, in the Diorama and the World map: the
 * screen's own up to the graphics tier's cap. High's draws a phone's 3x screen at 2x, under half the pixels.
 */
export const drawnPixelRatio = (devicePixelRatio: number, cap = TIERS.high.pixelRatio): number => Math.min(devicePixelRatio, cap);
