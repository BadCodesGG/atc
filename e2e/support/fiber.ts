import type { Page } from "@playwright/test";
import { STATE } from "../../scripts/lib/en-route.mjs";
import { fiber, GLOBE, selectOnMap } from "../../scripts/lib/page.mjs";
import { poll } from "./app";

/**
 * The one place a spec reaches the page's objects through React's fiber: the page exposes no handle on its
 * map, journey or Diorama camera. Everything else in e2e/ asserts on the DOM, roles, aria and the URL. These
 * wrap scripts/lib/page.mjs's fiber() and GLOBE, so the smokes and the specs read the page the same way.
 * Each read is an expression for page.evaluate (the app's CSP has no 'unsafe-eval', so never
 * page.waitForFunction with a string: poll with evaluate, as app.ts's `poll` does).
 */

/** The journey, or null with none. */
const JOURNEY = fiber(`typeof c.stage === "string" && typeof c.hex === "string" && c.origin`);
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

/** The Diorama's Handover band as the page reckons it (atc-app.tsx bandOf): near is its farthest view, metres. */
export const dioramaNear = (page: Page): Promise<number | null> => page.evaluate(`(() => { const s = ${SCENE}; return s ? s.bounds.maxDistance : null; })()`);

/** Selects the aircraft `hex` on the World map with a click where it is drawn, as a reader would (scripts/lib/page.mjs). */
export { selectOnMap };

/**
 * Raw expressions, for a spec that reads what MapState does not carry (the label layers, the graphics tier, the
 * Diorama's passes): each is a string for page.evaluate, wrapped as `(${GLOBE}).map.getZoom()`.
 *
 * - GLOBE: the World map's instance (GlobeMap), or null before it is made.
 * - EN_ROUTE: the En-route view's state (scripts/lib/en-route.mjs STATE).
 * - DIORAMA: the Diorama's scene (AirportScene), found from the model's own element, or null.
 * - JOURNEY_EXPR: the journey, or null with none.
 * - fiberFind: any other value React holds (scripts/lib/page.mjs fiber).
 */
export { GLOBE, STATE as EN_ROUTE, fiber as fiberFind };
export const DIORAMA = fiber(`c.composer && c.renderer && c.canvas instanceof HTMLCanvasElement`, { from: "[role='application']" });
export const JOURNEY_EXPR = JOURNEY;

/** Evaluates `expression` in the page until it is truthy (scripts/lib/page.mjs waitForTruthy); true, or false after `timeout` ms. */
export function truthy(page: Page, expression: string, timeout: number): Promise<boolean> {
  // app.ts's poll, answering false where it would throw, so the named check after it reports.
  return poll(() => page.evaluate(expression), Boolean, { timeout, every: 200, what: expression }).then(
    () => true,
    () => false,
  );
}
