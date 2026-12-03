import type { Page } from "@playwright/test";
import { STATE } from "../../scripts/lib/en-route.mjs";
import { fiber, GLOBE, selectOnMap as selectOnMapByClick } from "../../scripts/lib/page.mjs";

/**
 * The one place a spec reaches the page's objects through React's fiber: the page exposes no handle on its
 * map, journey or Diorama camera. Everything else in e2e/ asserts on the DOM, roles, aria and the URL. These
 * wrap scripts/lib/page.mjs's fiber() and GLOBE, so the smokes and the specs read the page the same way.
 * Each read is an expression for page.evaluate (the app's CSP has no 'unsafe-eval', so never
 * page.waitForFunction with a string: poll with evaluate, as `poll` here does).
 */

/** The journey, or null with none. */
const JOURNEY = fiber(`typeof c.stage === "string" && typeof c.hex === "string" && c.origin`);
/** The Diorama's camera rig (Orbit, Tower, Drone, Approach), found from the model's own element. */
const RIG = fiber(`typeof c.mode === "string" && typeof c.lookBy === "function"`, { from: "[role='application']" });
/** The Diorama's scene (AirportScene), found from the model's own element. */
const SCENE = fiber(`c.bounds && typeof c.bounds.maxDistance === "number" && c.homeView`, { from: "[role='application']" });

/** What the World map and its En-route view are doing now. */
export interface MapState {
  /** The airport the map is with ("atl"). */
  airport: string;
  zoom: number;
  pitch: number;
  bearing: number;
  centre: [number, number];
  /** The En-route camera the map shows ("map", "chase", "cockpit", "side", "top"). */
  camera: string | null;
  /** The En-route camera's button pressed on the card, by its label. */
  pressed: string | null;
  /** The terrain source's type ("raster-dem") while a 3D camera has it, else null. */
  source: string | null;
  /** Whether the map has terrain on. */
  terrain: boolean;
  /** The En-route aircraft layer's type ("custom") while a 3D camera draws it. */
  layer: string | null;
  /** How much of the 3D camera the view takes (0 to 1). */
  share: number;
  /** The journey's stage ("origin", "map", "destination", "arrived"), or null with none. */
  stage: string | null;
  /** The distance of the Journey's own Map shot, metres (what the Handover reads), or null with no journey. */
  shotDistance: number | null;
  /** The aircraft the map has selected, by hex. */
  selected: string | null;
}

const MAP_STATE = `(() => {
  const g = ${GLOBE};
  if (!g) return null;
  const s = ${STATE};
  const j = ${JOURNEY};
  const m = g.map;
  const c = m.getCenter();
  const v = j ? g.journeyView : null;
  return {
    airport: g.airport.code,
    zoom: m.getZoom(),
    pitch: m.getPitch(),
    bearing: m.getBearing(),
    centre: [c.lng, c.lat],
    camera: s ? s.camera : null,
    pressed: s ? s.pressed : null,
    source: s ? s.source : null,
    terrain: !!(s && s.terrain),
    layer: s ? s.layer : null,
    share: g.enRoute.share,
    stage: j ? j.stage : null,
    shotDistance: v ? v.distance : null,
    selected: g.selectedId ?? null,
  };
})()`;

/** The map's state, or null before the map is made. */
export const mapState = (page: Page): Promise<MapState | null> => page.evaluate(MAP_STATE);

/** The Diorama's camera mode ("orbit", "tower", "drone", "approach"), or null with no Diorama drawn. */
export const dioramaMode = (page: Page): Promise<string | null> => page.evaluate(`(() => { const r = ${RIG}; return r ? r.mode : null; })()`);

/** The Diorama's Handover band as the page reckons it (atc-app.tsx bandOf): near is its farthest view, metres. */
export const dioramaNear = (page: Page): Promise<number | null> => page.evaluate(`(() => { const s = ${SCENE}; return s ? s.bounds.maxDistance : null; })()`);

/** Selects the aircraft `hex` on the World map with a click where it is drawn, as a reader would (scripts/lib/page.mjs). */
export const selectOnMap = (page: Page, hex: string, options: { forgetRoute?: string | null } = {}): Promise<{ x: number; y: number }> => selectOnMapByClick(page, hex, options);

/** Where the map draws the aircraft `hex`, [lon, lat], or null when it does not. */
export const drawnAt = (page: Page, hex: string): Promise<[number, number] | null> =>
  page.evaluate(`(() => { const g = ${GLOBE}; const f = g && g.drawn.find((x) => x.properties.id === ${JSON.stringify(hex)}); return f ? f.geometry.coordinates : null; })()`);
