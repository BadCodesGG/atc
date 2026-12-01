/** The most device pixels a CSS pixel is drawn with, in the Diorama and the World map: a phone's 3x screen is drawn at 2x, under half the pixels. */
const MAX_PIXEL_RATIO = 2;

/** The pixel ratio to draw at on a screen of `devicePixelRatio`. */
export const drawnPixelRatio = (devicePixelRatio: number): number => Math.min(devicePixelRatio, MAX_PIXEL_RATIO);
