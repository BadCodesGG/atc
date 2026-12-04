import type { Page } from "@playwright/test";
import { GLOBE } from "./fiber";

/** The fewest base-map features (roads, water, places) on screen that count as a drawn base map. */
export const MIN_FEATURES = 20;

/** What the World map has drawn: whether its tiles are loaded, and how many of its base map's features are on screen. */
export interface BaseMapDrawn {
  loaded: boolean;
  features: number;
  enough: boolean;
}

/**
 * Reads what the map has drawn: whether its tiles are loaded, how many features of its base map (OpenFreeMap's tiles,
 * not the app's own airports and aircraft) are on screen, and whether that is at least MIN_FEATURES. Null before the map.
 */
export const baseMapDrawn = (page: Page): Promise<BaseMapDrawn | null> =>
  page.evaluate(`(() => { const g = ${GLOBE}; if (!g) return null; const m = g.map; const features = m.queryRenderedFeatures().filter((f) => f.source === "openfreemap").length; return { loaded: m.areTilesLoaded(), features, enough: features >= ${MIN_FEATURES} }; })()`) as Promise<BaseMapDrawn | null>;
