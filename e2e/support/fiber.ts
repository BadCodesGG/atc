import type { Page } from "@playwright/test";
import { STATE } from "../../scripts/lib/en-route.mjs";
import { fiber, GLOBE, selectOnMap } from "../../scripts/lib/page.mjs";
import { poll } from "./app";

/**
 * The one place a spec reaches the page's objects through React's fiber: the page exposes no handle on its
 * map, journey or Diorama camera. Everything else in e2e/ asserts on the DOM, roles, aria and the URL. These
 * wrap scripts/lib/page.mjs's fiber() and GLOBE (shared with scripts/measure-relief.mjs).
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

/** The En-route view's camera in detail (the cameras and chase specs): MapState's En-route part and what frames the aircraft. */
export interface CameraState {
  camera: string | null;
  pressed: string | null;
  source: string | null;
  terrain: boolean;
  layer: string | null;
  /** Frames the aircraft's custom layer has drawn. */
  drawn: number;
  /** The map's attribution text (the terrain's credit shows there in a 3D camera). */
  credit: string;
  /** The map's bearing, 0 to 360, and pitch. */
  bearing: number;
  pitch: number;
  /** The map's tilt limit: 78 on the flat map, 110 in a 3D camera. */
  maxPitch: number;
  centre: [number, number];
  /** The journey's aircraft mark, [lon, lat], or null. */
  aircraft: [number, number] | null;
  /** Whether the layer has a pose to draw the model at (false in Cockpit), null with no layer. */
  modelPosed: boolean | null;
  /** The haze shells the layer drew last frame, null with no layer. */
  haze: number | null;
  /** The pitch the address's `#map=` carries. */
  hashPitch: number;
}

const CAMERA_STATE = `(() => {
  const s = ${STATE};
  if (!s) return null;
  const g = ${GLOBE};
  const m = g.map;
  const c = m.getCenter();
  const mark = g.journeyData.features.find((f) => f.properties.part === "aircraft");
  const layer = m.getLayer("en-route-aircraft");
  return {
    camera: s.camera,
    pressed: s.pressed,
    source: s.source,
    terrain: !!s.terrain,
    layer: s.layer,
    drawn: s.drawn,
    credit: s.credit,
    bearing: ((m.getBearing() % 360) + 360) % 360,
    pitch: m.getPitch(),
    maxPitch: m.getMaxPitch(),
    centre: [c.lng, c.lat],
    aircraft: mark ? mark.geometry.coordinates : null,
    modelPosed: layer ? !!layer.implementation.pose : null,
    haze: layer ? layer.implementation.hazeDrawn : null,
    hashPitch: Number((/(?:^#|&)map=([^&]*)/.exec(location.hash)?.[1] ?? "").split("/")[4] ?? 0),
  };
})()`;

/** The En-route camera in detail, or null before the map is made. */
export const cameraState = (page: Page): Promise<CameraState | null> => page.evaluate(CAMERA_STATE);

/** Shows or hides the En-route aircraft's layer (to see what it draws, by the pixels it changes). */
export const setAircraftLayerVisible = (page: Page, visible: boolean): Promise<void> =>
  page.evaluate(`(() => { const g = ${GLOBE}; g.map.setLayoutProperty("en-route-aircraft", "visibility", ${visible ? '"visible"' : '"none"'}); })()`);

/** The point the map's camera looks at, in the page's pixels (the centre inside the map's padding). */
export const mapFocus = (page: Page): Promise<{ x: number; y: number }> =>
  page.evaluate(`(() => { const g = ${GLOBE}; const p = g.map.getPadding(); const r = g.map.getContainer().getBoundingClientRect(); return { x: r.left + p.left + (r.width - p.left - p.right) / 2, y: r.top + p.top + (r.height - p.top - p.bottom) / 2 }; })()`);

/** The map's container's middle, in the page's pixels. */
export const mapMiddle = (page: Page): Promise<{ x: number; y: number }> =>
  page.evaluate(`(() => { const r = ${GLOBE}.map.getContainer().getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);

/** A touch drag on the map's canvas from `from`, `steps` moves of `dx` pixels each, held (touchUp lets go). */
export const touchDrag = (page: Page, from: { x: number; y: number }, dx: number, steps: number): Promise<void> =>
  page.evaluate(`(async () => {
    const el = ${GLOBE}.map.getCanvasContainer();
    const at = (type, x, y) => el.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: "touch", isPrimary: true, button: type === "pointermove" ? -1 : 0, clientX: x, clientY: y, bubbles: true }));
    at("pointerdown", ${from.x}, ${from.y});
    for (let i = 1; i <= ${steps}; i++) { at("pointermove", ${from.x} + i * ${dx}, ${from.y}); await new Promise((r) => setTimeout(r, 16)); }
  })()`);

// ---- reads for the en-route-journey port (below this line) ----

/** The Diorama's camera rig (Orbit, Tower, Drone, Approach), found from the model's own element (read by en-route-journey.spec.ts and the camera specs). */
const JOURNEY_PORT_RIG = fiber(`typeof c.mode === "string" && typeof c.lookBy === "function"`, { from: "[role='application']" });

/** scripts/lib/en-route.mjs STATE as it reads, untouched: `terrain` is the map's terrain specification, or null with none. */
export interface EnRouteRaw {
  camera: string | null;
  source: string | null;
  terrain: unknown;
  layer: string | null;
  drawn: number;
  pitch: number;
  credit: string;
  pressed: string | null;
}

/** The En-route state as scripts/lib/en-route.mjs STATE reads it (terrain kept as the map gives it), or null before the map is made. */
export const enRouteRaw = (page: Page): Promise<EnRouteRaw | null> => page.evaluate(STATE);

/** What the page shows of the journey and the En-route view at one moment (the en-route-journey spec's sample on the way). */
export interface RideSample {
  /** When it was read, the page's Date.now(), ms. */
  t: number;
  onMap: boolean;
  stage: string | null;
  airport: string | null;
  camera: string | null;
  pressed: string | null;
  terrain: boolean;
  layer: string | null;
  drawn: number;
  pitch: number | null;
  bearing: number | null;
  zoom: number | null;
  share: number | null;
  /** The Diorama rig's camera ("orbit", "approach"), null with no Diorama. */
  mode: string | null;
  /** The flight card's text, its white space collapsed, its first 140 characters. */
  card: string;
}

const RIDE_SAMPLE = `(() => {
  const s = ${STATE};
  const g = ${GLOBE};
  const j = ${JOURNEY};
  const rig = ${JOURNEY_PORT_RIG};
  const card = document.querySelector("section[aria-label^='Followed flight'], section[aria-label^='Selected flight']");
  return {
    t: Date.now(),
    onMap: !!document.querySelector("main")?.dataset.onMap,
    stage: j ? j.stage : null,
    airport: g ? g.airport.code : null,
    camera: s ? s.camera : null,
    pressed: s ? s.pressed : null,
    terrain: !!(s && s.terrain),
    layer: s ? s.layer : null,
    drawn: s ? s.drawn : 0,
    pitch: g ? g.map.getPitch() : null,
    bearing: g ? g.map.getBearing() : null,
    zoom: g ? g.map.getZoom() : null,
    share: g ? g.enRoute.share : null,
    mode: rig ? rig.mode : null,
    card: card ? card.innerText.replace(/\\s+/g, " ").slice(0, 140) : "",
  };
})()`;

/** One sample of the journey and the En-route view now. */
export const rideSample = (page: Page): Promise<RideSample> => page.evaluate(RIDE_SAMPLE);

/** The Diorama rig's camera now ("orbit", "approach"), or null with no Diorama or none picked yet. */
export const dioramaRigModeNow = (page: Page): Promise<string | null> => page.evaluate(`(() => { const r = ${JOURNEY_PORT_RIG}; return r && r.mode ? r.mode : null; })()`);

/** A frame the map drew after a step of the share's ease: the page's time, the ease's clock (ms), the share, the map's tilt and the flat shot's (null while flat). */
export interface ShareFrame {
  t: number;
  at: number;
  share: number;
  pitch: number;
  flatPitch: number | null;
}

/** From now on records every frame the map draws after a step of the share's ease, in `window.__enRouteFrames` (shareFrames reads it). */
export const recordShareFrames = (page: Page): Promise<boolean> =>
  page.evaluate(`(() => {
  const g = ${GLOBE};
  const frames = (window.__enRouteFrames = []);
  let last = null;
  g.map.on("render", () => {
    const e = g.enRoute;
    if (e.shareEase.at === last) return;
    last = e.shareEase.at;
    frames.push({ t: Date.now(), at: last, share: e.share, pitch: g.map.getPitch(), flatPitch: e.flatShot ? e.flatShot.pitch : null });
  });
  return true;
})()`);

/** The frames recordShareFrames has recorded so far. */
export const shareFrames = (page: Page): Promise<ShareFrame[]> => page.evaluate(`window.__enRouteFrames ?? []`);

const AIRCRAFT_DRAWN_AT = `(() => {
  const g = ${GLOBE};
  const l = g && g.map.getLayer("en-route-aircraft");
  const d = l && l.implementation.drawnAt;
  if (!d) return null;
  const c = g.map.getContainer();
  return { x: (d.x + 1) / 2 * c.clientWidth, y: (1 - d.y) / 2 * c.clientHeight };
})()`;

/** Where the en-route layer last drew the aircraft's origin, in the map's CSS pixels; null before it has. */
export const aircraftDrawnAt = (page: Page): Promise<{ x: number; y: number } | null> => page.evaluate(AIRCRAFT_DRAWN_AT);

/** aircraftDrawnAt with the frames the layer has drawn, read at once; null before it has drawn. */
export const aircraftDrawnAtFrames = (page: Page): Promise<{ x: number; y: number; frames: number } | null> =>
  page.evaluate(`(() => { const at = ${AIRCRAFT_DRAWN_AT}; const s = ${STATE}; return at && s ? { ...at, frames: s.drawn } : null; })()`);

/** The 3D view's air on the map now: whether the hillshade layer is in, and the sky's colours; null before the map is made. */
export const mapAir = (page: Page): Promise<{ hillshade: boolean; sky: unknown; horizon: unknown } | null> =>
  page.evaluate(`(() => { const g = ${GLOBE}; if (!g) return null; const sky = g.map.getSky() || {}; return { hillshade: !!g.map.getLayer("hillshade"), sky: sky["sky-color"] ?? null, horizon: sky["horizon-color"] ?? null }; })()`);

/** The map's framing point: the middle of its padded view, in the map's CSS pixels, where every 3D camera but Cockpit draws the aircraft. */
export const mapFramingPoint = (page: Page): Promise<{ x: number; y: number }> =>
  page.evaluate(`(() => { const g = ${GLOBE}; const p = g.map.getPadding(); const c = g.map.getContainer(); return { x: (p.left + c.clientWidth - p.right) / 2, y: (p.top + c.clientHeight - p.bottom) / 2 }; })()`);

// ---- reads for the journey-live and journey-procedures ports (below this line) ----

/**
 * The Diorama rig's camera and whether its ease is over (cameras.ts CameraRig: no switch waiting for a frame, no ease
 * under way), or null with no rig. Throws when the rig no longer carries the fields this reads, so a renamed field
 * fails here, by name, rather than as a wait that never ends.
 */
export const dioramaRig = (page: Page): Promise<{ mode: string; eased: boolean } | null> =>
  page.evaluate(`(() => {
    const r = ${JOURNEY_PORT_RIG};
    if (!r) return null;
    if (typeof r.pending !== "boolean" || !("from" in r)) throw new Error("the Diorama's rig has no pending or from (cameras.ts CameraRig)");
    return { mode: r.mode, eased: !r.pending && r.from === null };
  })()`);

/** The Diorama's follow (the aircraft its camera follows), found from the model's own element: it lives in the Viewer, below `main`. */
const DIORAMA_FOLLOW_TEST = `typeof c === "object" && typeof c.id === "string" && typeof c.distance === "number" && "angle" in c`;
const DIORAMA_FOLLOW = fiber(DIORAMA_FOLLOW_TEST, { from: "[role='application']" });
/** The same, as the ref that holds it, so a spec can clear it. */
const DIORAMA_FOLLOW_REF = fiber(DIORAMA_FOLLOW_TEST, { from: "[role='application']", ref: true });

/** What the page shows of a followed flight (journey-live.spec.ts). */
export interface JourneyShown {
  /** Whether the World map shows (main's data-on-map). */
  onMap: boolean;
  /** The journey's stage, or null with none. */
  stage: string | null;
  /** How long the journey has had no fix of its flight, ms (on the feed's clock), or null with no journey. */
  lostMs: number | null;
  /** The callsign the Selected flight card's title shows. */
  callsign: string | null;
  /** The Selected flight card's text, its white space collapsed. */
  selected: string | null;
  /** The Followed flight card's text. */
  followed: string | null;
  /** The journey panel's text. */
  panel: string | null;
}

const JOURNEY_SHOWN = `(() => {
  const text = (s) => { const e = document.querySelector(s); return e ? e.innerText.replace(/\\s+/g, " ") : null; };
  const h2 = document.querySelector("section[aria-label^='Selected flight'] h2");
  const j = ${JOURNEY};
  return { onMap: !!document.querySelector("main")?.dataset.onMap, stage: j ? j.stage : null, lostMs: j ? j.lostFor() : null, callsign: h2 ? h2.textContent : null, selected: text("section[aria-label^='Selected flight']"), followed: text("section[aria-label^='Followed flight']"), panel: text("[data-journey]") };
})()`;

/** What the page shows of the followed flight now. */
export const journeyShown = (page: Page): Promise<JourneyShown> => page.evaluate(JOURNEY_SHOWN);

/** The id (the hex, as the movements list's `data-row` has it) of the flight the Diorama's camera follows, or null with none. */
export const dioramaFollowId = (page: Page): Promise<string | null> => page.evaluate(`(() => { const f = ${DIORAMA_FOLLOW}; return f ? f.id : null; })()`);

/**
 * The airport the journey set out from as it holds it (journey-follow.ts Journey.origin: the route's, or a built
 * stand-in), its code and whether the route named it; null with no journey. Throws when the journey no longer
 * carries those fields, so a rename fails here, by name.
 */
export const journeyOrigin = (page: Page): Promise<{ code: string; known: boolean } | null> =>
  page.evaluate(`(() => {
    const j = ${JOURNEY};
    if (!j) return null;
    if (!j.origin || typeof j.origin.code !== "string" || typeof j.originKnown !== "boolean") throw new Error("the journey has no origin or originKnown (journey-follow.ts Journey)");
    return { code: j.origin.code, known: j.originKnown };
  })()`);

/** Whether there is a journey, and whether the Diorama's camera follows a flight. */
export const journeyAndFollow = (page: Page): Promise<{ journey: boolean; follow: boolean }> => page.evaluate(`({ journey: !!(${JOURNEY}), follow: !!(${DIORAMA_FOLLOW}) })`);

/** Clears the Diorama's follow, as a scene rebuilt or a Viewer remounted does (not the reader); 1 when there was one to clear, else 0. */
export const clearDioramaFollow = (page: Page): Promise<number> => page.evaluate(`(() => { const r = ${DIORAMA_FOLLOW_REF}; if (!r || !r.current) return 0; r.current = null; return 1; })()`);

/** A point on screen, in the map's own pixels. */
export interface ScreenPoint {
  x: number;
  y: number;
}

/** What the map shows of the followed flight now (journey-procedures.spec.ts). */
export interface JourneySample {
  onMap: boolean;
  /** Everything the page shows of the flight, which changes as the recording plays: what a stall watch reads. */
  sig: string;
  /** The Followed flight card's text. */
  card: string;
  /** The procedure lines the card cites. */
  lines: string[];
  /** The journey's lines on the map: the dashed estimate ahead, the climb-out, the approach, and the aircraft's mark. */
  left: [number, number][] | null;
  climbOut: [number, number][] | null;
  approach: [number, number][] | null;
  aircraft: [number, number] | null;
  /** With an approach drawn: where the aircraft and the approach's end are on screen, and the strip of map the Sheet leaves. */
  screen: { aircraft: ScreenPoint; end: ScreenPoint; strip: { left: number; top: number; right: number; bottom: number } } | null;
}

const JOURNEY_SAMPLE = `(() => {
  const g = ${GLOBE};
  const features = g && g.journeyData ? g.journeyData.features : [];
  const line = (part) => features.find((f) => f.properties.part === part)?.geometry.coordinates ?? null;
  const card = document.querySelector("section[aria-label^='Followed flight']");
  return {
    onMap: !!document.querySelector("main")?.dataset.onMap,
    sig: [...document.querySelectorAll("section[aria-label^='Selected flight'], section[aria-label^='Followed flight']")].map((e) => e.innerText).join("|").replace(/\\s+/g, " "),
    card: card ? card.innerText.replace(/\\s+/g, " ") : "",
    lines: card ? [...card.querySelectorAll("[data-journey-procedure]")].map((e) => e.textContent) : [],
    left: line("left"),
    climbOut: line("climb-out"),
    approach: line("approach"),
    aircraft: line("aircraft"),
    screen: g && card && line("approach") ? (() => {
      const at = (c) => { const p = g.map.project(c); return { x: p.x, y: p.y }; };
      const rect = (e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
      return {
        aircraft: at(features.find((f) => f.properties.part === "aircraft").geometry.coordinates),
        end: at(line("approach").at(-1)),
        strip: (() => {
          const sheet = document.querySelector("[data-sheet]");
          const r = rect(sheet);
          const docked = sheet.dataset.sheet === "docked";
          return { left: 0, top: rect(document.querySelector("[data-top-chrome]")).bottom, right: docked && r.width ? r.left : innerWidth, bottom: docked ? innerHeight : r.top };
        })(),
      };
    })() : null,
  };
})()`;

/** What the map shows of the followed flight now. */
export const journeySample = (page: Page): Promise<JourneySample> => page.evaluate(JOURNEY_SAMPLE);

/** Whether the map has learned a route for `callsign` (the recorded routes load just after the map). */
export const mapHasRoute = (page: Page, callsign: string): Promise<boolean> => page.evaluate(`(() => { const g = ${GLOBE}; return !!g && g.routes.has(${JSON.stringify(callsign)}); })()`);

/** Sets the route the map has learned for `callsign`, or forgets it with null (before the flight is picked: the map keeps the first route it learns). */
export const setMapRoute = (page: Page, callsign: string, route: Record<string, unknown> | null): Promise<void> =>
  page.evaluate(`(() => { const g = ${GLOBE}; ${route ? `g.routes.set(${JSON.stringify(callsign)}, ${JSON.stringify(route)})` : `g.routes.delete(${JSON.stringify(callsign)})`}; })()`);

/** The last point of the approach the map draws for the journey, [lon, lat], or null with none. */
export const journeyApproachEnd = (page: Page): Promise<[number, number] | null> =>
  page.evaluate(`(() => { const g = ${GLOBE}; return g && g.journeyData ? (g.journeyData.features.find((f) => f.properties.part === "approach")?.geometry.coordinates.at(-1) ?? null) : null; })()`);

// ---- reads for the path-card, resume-follow and card-photo ports (below this line) ----

/** The journey's way drawn in the air (way-aloft-layer.ts), the layer's id. */
const PATH_ALOFT = "journey-aloft";
/** The map's own lines for the way left, on the ground: hidden while the way is drawn in the air. */
const PATH_GROUND_LINES = ["journey-left", "journey-procedure", "journey-procedure-casing"];
const PATH_FOLLOWED = "section[aria-label^='Followed flight']";

/** The Journey card's Landing line and the way drawn in the air at one moment (path-card.spec.ts). */
export interface PathSample {
  /** The card's Landing line, or null with none. */
  landing: string | null;
  /** The Journey card's text, its white space collapsed. */
  card: string;
  /** The stage the card names (Climbing, Cruising, Descending, Landing soon, Departing, Landed), read by its text. */
  stage: string;
  camera: string | null;
  share: number | null;
  terrain: boolean;
  /** Whether the way-aloft layer is on the map. */
  aloft: boolean;
  /** Frames the way-aloft layer has drawn. */
  drawn: number;
  /** How many points each part of the way in the air has, null with no way. */
  parts: { climbOut: number; left: number; approach: number } | null;
  /** The way's length and the straight way from its first point to its last, statute miles. */
  wayMi: number | null;
  straightMi: number | null;
  /** The ground lines' visibility, in PATH_GROUND_LINES's order. */
  ground: string[];
}

const PATH_SAMPLE = `(() => {
  const g = ${GLOBE};
  const m = g?.map;
  const layer = m?.getLayer(${JSON.stringify(PATH_ALOFT)})?.implementation ?? null;
  const way = layer?.way ?? null;
  const metres = (pts) => {
    const R = 6371008.8;
    const rad = Math.PI / 180;
    let n = 0;
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      const h = Math.sin(((b[1] - a[1]) * rad) / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(((b[0] - a[0]) * rad) / 2) ** 2;
      n += 2 * R * Math.asin(Math.sqrt(h));
    }
    return n;
  };
  const all = way ? [...way.climbOut, ...way.left, ...way.approach] : [];
  const card = document.querySelector(${JSON.stringify(PATH_FOLLOWED)});
  return {
    landing: document.querySelector(${JSON.stringify(`${PATH_FOLLOWED} [data-landing]`)})?.textContent ?? null,
    card: card?.innerText.replace(/\\s+/g, " ") ?? "",
    stage: card?.textContent.match(/Climbing|Cruising|Descending|Landing soon|Departing|Landed/)?.[0] ?? "",
    camera: g?.enRouteCamera ?? null,
    share: g?.enRoute.share ?? null,
    terrain: !!m?.getTerrain(),
    aloft: !!layer,
    drawn: layer?.drawnFrames ?? 0,
    parts: way ? { climbOut: way.climbOut.length, left: way.left.length, approach: way.approach.length } : null,
    wayMi: way ? (metres(way.climbOut) + metres(way.left) + metres(way.approach)) / 1609.344 : null,
    straightMi: all.length > 1 ? metres([all[0], all.at(-1)]) / 1609.344 : null,
    ground: m ? ${JSON.stringify(PATH_GROUND_LINES)}.map((id) => m.getLayoutProperty(id, "visibility") ?? "visible") : [],
  };
})()`;

/** The Landing line and the way in the air, read in one evaluate (the card's miles and the line drawn are one moment). */
export const pathSample = (page: Page): Promise<PathSample> => page.evaluate(PATH_SAMPLE);

/** The map's pitch, bearing and zoom now. */
export const mapPose = (page: Page): Promise<[number, number, number]> => page.evaluate(`(() => { const m = ${GLOBE}.map; return [m.getPitch(), m.getBearing(), m.getZoom()]; })()`);

/**
 * Whether the En-route camera `camera` has settled with the way in the air (path-card.spec.ts): on Map, the
 * 3D view gone (no terrain, no way-aloft layer); in a 3D camera, its share whole, every tile in, the aircraft's layer
 * there and the way drawn more than `drawnBefore` + 3 frames.
 */
export const pathCameraSettled = (page: Page, camera: string, drawnBefore: number): Promise<boolean> =>
  page.evaluate(
    camera === "map"
      ? `(() => { const g = ${GLOBE}; return !!g && g.enRouteCamera === "map" && !g.map.getTerrain() && !g.map.getLayer(${JSON.stringify(PATH_ALOFT)}); })()`
      : `(() => { const g = ${GLOBE}; const m = g && g.map; const l = m && m.getLayer(${JSON.stringify(PATH_ALOFT)}); return !!l && g.enRouteCamera === ${JSON.stringify(camera)} && g.enRoute.share > 0.99 && m.areTilesLoaded() && !!m.getLayer("en-route-aircraft") && l.implementation.drawnFrames > ${drawnBefore} + 3; })()`,
  );

/** What wayAloftOnScreen finds: the way's points in the frame, those the map draws the line at, by part, and the other frame's tally. */
export interface WayOnScreen {
  inFrame: number;
  hits: number;
  byPart: Record<string, { of: number; hits: number }>;
  other?: string;
}

/**
 * Whether the map draws the way left where the way-aloft layer says it is (path-card.spec.ts): three
 * frames in a row, the layer shown, hidden and shown again, each read off the map's canvas in its render event with the
 * points the layer reports for that frame (those on the page and not under the Sheet or the bars). A point is seen where
 * the frame with the layer differs there from the one without by more than `drawnDiff` (the most of R, G and B) within
 * `nearPx` CSS px; the weaker of the two shown frames stands for both.
 */
export const wayAloftOnScreen = (page: Page, { drawnDiff = 40, nearPx = 4 }: { drawnDiff?: number; nearPx?: number } = {}): Promise<WayOnScreen> =>
  page.evaluate(`(async () => {
    const m = ${GLOBE}.map;
    const layer = m.getLayer(${JSON.stringify(PATH_ALOFT)})?.implementation;
    if (!layer) return { inFrame: 0, hits: 0, byPart: {} };
    const canvas = m.getCanvas();
    const box = canvas.getBoundingClientRect();
    const ratio = canvas.width / canvas.clientWidth;
    const frame = (visibility) =>
      new Promise((done) => {
        m.once("render", () => {
          const copy = new OffscreenCanvas(canvas.width, canvas.height);
          const ctx = copy.getContext("2d");
          ctx.drawImage(canvas, 0, 0);
          const points = layer.screenPoints().filter((p) => document.elementFromPoint(p.x + box.left, p.y + box.top) === canvas);
          done({ image: ctx.getImageData(0, 0, canvas.width, canvas.height), points });
        });
        m.setLayoutProperty(${JSON.stringify(PATH_ALOFT)}, "visibility", visibility);
        m.triggerRepaint();
      });
    const on = await frame("visible");
    const off = await frame("none");
    const on2 = await frame("visible");
    const { width, height } = off.image;
    const radius = Math.round(${nearPx} * ratio);
    const drawnAt = (shot, p) => {
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const [x, y] = [Math.round(p.x * ratio + dx), Math.round(p.y * ratio + dy)];
          if (x < 0 || y < 0 || x >= width || y >= height) continue;
          const k = (y * width + x) * 4;
          const d = Math.max(...[0, 1, 2].map((c) => Math.abs(shot.image.data[k + c] - off.image.data[k + c])));
          if (d > ${drawnDiff}) return true;
        }
      }
      return false;
    };
    const judge = (shot) => {
      const byPart = {};
      let hits = 0;
      for (const p of shot.points) {
        const hit = drawnAt(shot, p);
        byPart[p.part] ??= { of: 0, hits: 0 };
        byPart[p.part].of++;
        if (hit) {
          byPart[p.part].hits++;
          hits++;
        }
      }
      return { inFrame: shot.points.length, hits, byPart };
    };
    const [first, second] = [judge(on), judge(on2)];
    return first.hits / Math.max(1, first.inFrame) <= second.hits / Math.max(1, second.inFrame) ? { ...first, other: second.hits + "/" + second.inFrame } : { ...second, other: first.hits + "/" + first.inFrame };
  })()`);

/** The way flown's line width on the map now, as its paint property gives it. */
export const flownLineWidth = (page: Page): Promise<unknown> => page.evaluate(`${GLOBE}.map.getPaintProperty("journey-flown", "line-width")`);

/** Where the map draws the aircraft `hex` now, [longitude, latitude], or null while it does not. */
export const drawnLonLat = (page: Page, hex: string): Promise<[number, number] | null> =>
  page.evaluate(`(() => { const g = ${GLOBE}; const f = g && g.drawn.find((x) => x.properties.id === ${JSON.stringify(hex)}); return f ? f.geometry.coordinates : null; })()`);

/** Lets go of touchDrag's touch. */
export const touchUp = (page: Page): Promise<void> =>
  page.evaluate(`(() => { ${GLOBE}.map.getCanvasContainer().dispatchEvent(new PointerEvent("pointerup", { pointerId: 7, pointerType: "touch", isPrimary: true, bubbles: true })); })()`);

// ---- reads for the camera and resume matrix specs ----

/** The En-route camera and the followed flight's own pose at one moment (the camera matrix on `fixture=journey`, where the track and the climb change). */
export interface RideFraming {
  /** The journey's stage, or null with none. */
  stage: string | null;
  /** The airport the map is with ("atl", "clt"), or null before the map is made. */
  airport: string | null;
  camera: string | null;
  pressed: string | null;
  terrain: boolean;
  layer: string | null;
  /** Frames the aircraft's custom layer has drawn. */
  drawn: number;
  /** The map's bearing, 0 to 360, its pitch and its tilt limit; null before the map is made. */
  bearing: number | null;
  pitch: number | null;
  maxPitch: number | null;
  /** The distance of the Journey's own Map shot, metres, or null with no journey. */
  shotDistance: number | null;
  /**
   * The journey's fix now (Journey.fix): its track, 0 to 360, and its climb angle as enRoutePose reckons it (vertical
   * rate over ground speed, at most 20 degrees either way, 0 on the ground or with no rate); null with no fix.
   */
  track: number | null;
  climbDeg: number | null;
  onGround: boolean | null;
}

const RIDE_FRAMING = `(() => {
  const g = ${GLOBE};
  const s = ${STATE};
  const j = ${JOURNEY};
  const f = j ? j.fix() : null;
  const m = g ? g.map : null;
  const v = j && g ? g.journeyView : null;
  let climb = null;
  if (f) {
    climb = 0;
    if (!f.onGround && f.verticalRateFpm !== null) {
      climb = (Math.atan2((f.verticalRateFpm * 0.3048) / 60, (Math.max(0, f.groundSpeedKt ?? 0) * 1852) / 3600) * 180) / Math.PI;
      climb = Math.max(-20, Math.min(20, climb));
    }
  }
  return {
    stage: j ? j.stage : null,
    airport: g ? g.airport.code : null,
    camera: s ? s.camera : null,
    pressed: s ? s.pressed : null,
    terrain: !!(s && s.terrain),
    layer: s ? s.layer : null,
    drawn: s ? s.drawn : 0,
    bearing: m ? ((m.getBearing() % 360) + 360) % 360 : null,
    pitch: m ? m.getPitch() : null,
    maxPitch: m ? m.getMaxPitch() : null,
    shotDistance: v ? v.distance : null,
    track: f ? ((f.headingDeg % 360) + 360) % 360 : null,
    climbDeg: climb,
    onGround: f ? !!f.onGround : null,
  };
})()`;

/** The En-route camera and the followed flight's pose, read in one evaluate (the camera's framing is judged against the pose of the same moment). */
export const rideFraming = (page: Page): Promise<RideFraming> => page.evaluate(RIDE_FRAMING);

// ---- reads for the fallback, arrival and live follow specs ----

/**
 * Loses the World map's WebGL context through WEBGL_lose_context, as a GPU reset or a driver crash does, and keeps
 * the context and the extension on the page (window.__atcLostMap) for mapContextLost and restoreMapContext. False
 * when the map has no context or no such extension.
 */
export const loseMapContext = (page: Page): Promise<boolean> =>
  page.evaluate(`(() => {
    const g = ${GLOBE};
    const c = g && g.map.painter && g.map.painter.context;
    const gl = c && c.gl;
    const ext = gl && gl.getExtension("WEBGL_lose_context");
    if (!ext) return false;
    window.__atcLostMap = { gl, ext };
    ext.loseContext();
    return true;
  })()`);

/** Whether the context loseMapContext lost is lost now; null before it ran. */
export const mapContextLost = (page: Page): Promise<boolean | null> => page.evaluate(`(() => { const l = window.__atcLostMap; return l ? l.gl.isContextLost() : null; })()`);

/** Gives the context loseMapContext lost back (the browser fires webglcontextrestored); false before it ran. */
export const restoreMapContext = (page: Page): Promise<boolean> => page.evaluate(`(() => { const l = window.__atcLostMap; if (!l) return false; l.ext.restoreContext(); return true; })()`);

/** From now on counts the frames the World map renders (its render events), in window.__atcMapRenders; false before the map is made. */
export const countMapRenders = (page: Page): Promise<boolean> =>
  page.evaluate(`(() => {
    const g = ${GLOBE};
    if (!g) return false;
    if (!window.__atcMapRenders) {
      const n = (window.__atcMapRenders = { frames: 0 });
      g.map.on("render", () => n.frames++);
    }
    return true;
  })()`);

/** The frames countMapRenders has counted so far. */
export const mapRenders = (page: Page): Promise<number> => page.evaluate(`window.__atcMapRenders ? window.__atcMapRenders.frames : 0`);

/** What the World map's style has of the 3D view now (mapStyle3D). */
export interface MapStyle3D {
  terrain: boolean;
  terrainSource: boolean;
  hillshade: boolean;
  /** The flat map's mark for the followed flight: "visible" or "none", null with no such layer. */
  marker: string | null;
  maxPitch: number;
}

/** The World map's style's 3D parts now: terrain, its source, the relief, the followed flight's flat marker, the tilt limit; null with no style (a lost context). */
export const mapStyle3D = (page: Page): Promise<MapStyle3D | null> =>
  page.evaluate(`(() => {
    const g = ${GLOBE};
    const m = g && g.map;
    if (!m || !m.style) return null;
    return {
      terrain: !!m.getTerrain(),
      terrainSource: !!m.getSource("terrain"),
      hillshade: !!m.getLayer("hillshade"),
      marker: m.getLayer("journey-aircraft") ? (m.getLayoutProperty("journey-aircraft", "visibility") ?? "visible") : null,
      maxPitch: m.getMaxPitch(),
    };
  })()`);

/** A frame the En-route view stepped the 3D camera's share in (recordArrivalFrames). */
export interface ArrivalFrame {
  /** The page's Date.now() at the step, ms. */
  t: number;
  /** The share's ease's own clock at its step, ms. */
  at: number | null;
  share: number;
  /** The distance of the Journey's own Map shot (what the Handover reads), metres. */
  distance: number;
  airport: string;
  stage: string;
  /** The En-route camera chosen. */
  camera: string;
  terrain: boolean;
}

/**
 * From now on records, in window.__atcArrivalFrames, every frame the En-route view steps the 3D camera's share in (its
 * steer, once a frame): the share with the Journey's shot distance that frame placed (what the Handover reads next
 * frame), the airport and the stage. Read as steer returns, not on the map's render: the frame whose share reaches 0
 * is the one the destination's Diorama covers the map in, and the Handover drops the 3D view in that same frame,
 * before the map renders it (on software GL a frame can take longer than the whole 1.2 s ease). False with no journey.
 */
export const recordArrivalFrames = (page: Page): Promise<boolean> =>
  page.evaluate(`(() => {
    const g = ${GLOBE};
    const j = ${JOURNEY};
    if (!g || !j) return false;
    const frames = (window.__atcArrivalFrames = []);
    const e = g.enRoute;
    const steer = e.steer;
    let last = null;
    e.steer = function (...args) {
      const drawn = steer.apply(this, args);
      if (e.shareEase.at !== last) {
        last = e.shareEase.at;
        const shot = e.shot;
        frames.push({ t: Date.now(), at: last, share: e.share, distance: shot ? shot.distance : g.journeyView.distance, airport: g.airport.code, stage: j.stage, camera: g.enRouteCamera, terrain: !!g.map.getTerrain() });
      }
      return drawn;
    };
    return true;
  })()`);

/** The frames recordArrivalFrames has recorded so far. */
export const arrivalFrames = (page: Page): Promise<ArrivalFrame[]> => page.evaluate(`window.__atcArrivalFrames ?? []`);

/** An aircraft the World map draws now: its hex, its kind (cruise, arriving, departing, ground), its altitude (ft), whether the filters mute it, where it is and where on the page it is drawn. */
export interface DrawnAircraft {
  id: string;
  kind: string;
  altitude: number;
  muted: boolean;
  at: [number, number];
  x: number;
  y: number;
}

/**
 * Centres the World map on where it draws `hex`, at `zoom`, as a reader pans to it. The map draws only what is in
 * view, so a flight off screen is not among what it draws: with `wide` ([lon, lat, zoom], a view that holds the
 * flight) the map is taken there instead, flat, for the flight to be drawn and picked. False when it neither draws
 * the flight nor has a `wide` view to go to.
 */
export const lookAtDrawn = (page: Page, hex: string, zoom: number, wide: [number, number, number] | null = null): Promise<boolean> =>
  page.evaluate(`(() => {
    const g = ${GLOBE};
    if (!g) return false;
    const f = g.drawn.find((x) => x.properties.id === ${JSON.stringify(hex)});
    const wide = ${JSON.stringify(wide)};
    if (f) g.map.jumpTo({ center: f.geometry.coordinates, zoom: ${zoom}, pitch: 0, bearing: 0 });
    else if (wide) g.map.jumpTo({ center: [wide[0], wide[1]], zoom: wide[2], pitch: 0, bearing: 0 });
    else return false;
    return true;
  })()`);

/** Every aircraft the World map draws now (an empty list before the map is made). */
export const drawnAircraft = (page: Page): Promise<DrawnAircraft[]> =>
  page.evaluate(`(() => {
    const g = ${GLOBE};
    if (!g) return [];
    const box = g.map.getContainer().getBoundingClientRect();
    return g.drawn.map((f) => {
      const p = g.map.project(f.geometry.coordinates);
      return { id: f.properties.id, kind: f.properties.kind, altitude: f.properties.altitude, muted: !!f.properties.muted, at: f.geometry.coordinates, x: box.left + p.x, y: box.top + p.y };
    });
  })()`);

// ---- reads for the map-select, shared-tracker and tracker-motion ports ----

/** Takes the aircraft `hex` out of the World map's own tracker (the fixture's sky), as a flight that leaves the feed. */
export const dropFromMapSky = (page: Page, hex: string): Promise<void> =>
  page.evaluate(`(() => { const g = ${GLOBE}; g.ownTracker.tracks.delete(${JSON.stringify(hex)}); })()`);

/** The journey, looked for in each hook's state as well as its refs. */
const JOURNEY_HELD = fiber(`typeof c.stage === "string" && typeof c.hex === "string" && c.origin`, { state: true });
/** The Diorama's traffic (its tracker, its view and its clock), found from the model's own element. */
const DIORAMA_TRAFFIC = fiber(`c.tracker && typeof c.tracker.at === "function" && c.view && typeof c.clock === "function"`, { from: "[role='application']", state: true });

/** Whether the journey has a fix for its flight yet. */
export const journeyHasFix = (page: Page): Promise<boolean> => page.evaluate(`(() => { const j = ${JOURNEY_HELD}; return !!(j && j.fix() !== null); })()`);

/** Where the journey has its followed flight now, [longitude, latitude] (its last fix), or null with no journey or no fix yet: a followed flight is drawn by the journey, not in the map's traffic (drawnLonLat). */
export const journeyLonLat = (page: Page): Promise<[number, number] | null> =>
  page.evaluate(`(() => { const j = ${JOURNEY_HELD}; const f = j && j.fix(); return f ? [f.longitude, f.latitude] : null; })()`);

/** A pose as one view has the flight: [latitude, longitude, altitude ft, heading degrees]. */
export type SharedPose = [number, number, number, number];

/** Where each view has the flight `hex` inside one animation frame, and the moment each read. */
export interface SharedFrame {
  /** Which of the three could not be found, when one could not. */
  missing?: string[];
  /** Whether the World map's shared tracker is the journey's. */
  sameTracker: boolean;
  dioramaAt: number;
  mapAt: number;
  journeyAt: number;
  diorama: SharedPose | null;
  map: SharedPose | null;
  journey: SharedPose | null;
  /** The shared tracker's samples of the flight. */
  samples: number;
  /** The feeds that have listed the flight in the shared tracker, sorted. */
  feeds: string[];
}

/** Inside one animation frame: where the Diorama, the World map and the Journey have the flight `hex`, and the moment each read. */
export const sharedFrame = (page: Page, hex: string): Promise<SharedFrame> =>
  page.evaluate(`new Promise((resolve) => requestAnimationFrame(() => {
  const g = ${GLOBE};
  const j = ${JOURNEY_HELD};
  const traffic = ${DIORAMA_TRAFFIC};
  if (!g || !j || !traffic) return resolve({ missing: [!g && "map", !j && "journey", !traffic && "traffic"].filter(Boolean) });
  const hex = ${JSON.stringify(hex)};
  const dioramaAt = traffic.clock();
  const d = traffic.tracker.at(dioramaAt).find((a) => a.id === hex);
  const tracker = g.sharedSky && g.sharedSky.tracker;
  const mapAt = g.trafficTime();
  const m = tracker ? tracker.one(hex, mapAt, { frame: { latitude: 39, longitude: -96 } }) : null;
  const f = j.fix();
  resolve({
    sameTracker: !!tracker && g.sharedSky === j.sky,
    dioramaAt, mapAt, journeyAt: j.sky.time(),
    diorama: d ? [d.latitude, d.longitude, d.altitudeFt, d.headingDeg] : null,
    map: m ? [m.latitude, m.longitude, m.altitudeFt, m.headingDeg] : null,
    journey: f ? [f.latitude, f.longitude, f.altitudeFt, f.headingDeg] : null,
    samples: tracker?.tracks.get(hex)?.samples.length ?? 0,
    feeds: [...(tracker?.tracks.get(hex)?.listed.keys() ?? [])].sort(),
  });
}))`);

/** One frame the airport's tracker was asked for: its moment, and each aircraft as [id, x, y, ground speed kt, on ground, heading known, heading degrees]. */
export interface MotionFrame {
  time: number;
  aircraft: [string, number, number, number | null, boolean, boolean, number][];
}

/** Finds the airport's tracker in the Viewer's state and records every frame it is asked for, plus a 60 Hz read on the page's own clock. */
const HOOK_MOTION = `(async () => {
  const el = document.querySelector("[role='application']");
  const key = el && Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
  if (!key) return false;
  const isTraffic = (c) => c && typeof c === "object" && c.tracker && typeof c.tracker.at === "function" && typeof c.tracker.add === "function" && c.view && typeof c.clock === "function";
  for (let f = el[key]; f; f = f.return) {
    for (let h = f.memoizedState; h; h = h.next) {
      const c = isTraffic(h.memoizedState) ? h.memoizedState : isTraffic(h.memoizedState?.current) ? h.memoizedState.current : null;
      if (!c) continue;
      if (window.__motion) return true;
      const tracker = c.tracker;
      const at = tracker.at.bind(tracker);
      const frames = [];
      window.__motion = frames;
      tracker.at = (time) => {
        const out = at(time);
        if (frames.length === 0 || frames.at(-1).time !== time) frames.push({ time, aircraft: out.map((a) => [a.id, a.x, a.y, a.groundSpeedKt, a.onGround, a.headingKnown, a.headingDeg]) });
        return out;
      };
      let world = null;
      for (let g = el[key]; g && !world; g = g.return) if (g.memoizedProps && g.memoizedProps.world && typeof g.memoizedProps.world.sky === "function") world = g.memoizedProps.world;
      const sky = world ? await world.sky() : null;
      const fresh = sky && typeof sky.clock === "function" ? () => sky.clock() : c.clock;
      window.setInterval(() => tracker.at(fresh()), 1000 / 60);
      return true;
    }
  }
  return false;
})()`;

/** Hooks the airport's tracker so every frame it is asked for is recorded (motionFrames); false until the tracker is found. */
export const hookTrackerMotion = (page: Page): Promise<boolean> => page.evaluate(HOOK_MOTION);

/** Whether a recorded frame has drawn any aircraft yet. */
export const motionDrawn = (page: Page): Promise<boolean> => page.evaluate(`(window.__motion || []).some((f) => f.aircraft.length > 0)`);

/** Forgets the frames recorded so far, so the record starts now. */
export const clearMotionFrames = (page: Page): Promise<void> => page.evaluate(`void (window.__motion.length = 0)`);

/** The frames hookTrackerMotion has recorded. */
export const motionFrames = (page: Page): Promise<MotionFrame[]> => page.evaluate(`window.__motion`);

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

/**
 * How many frames the Diorama draws a second, counted over `ms` from its own render calls: its scene's render is
 * wrapped for the span and put back after.
 */
export const dioramaFramesPerSecond = (page: Page, ms: number): Promise<number> =>
  page.evaluate(`new Promise((resolve) => {
    const s = ${DIORAMA};
    const render = s.render;
    let frames = 0;
    s.render = function (...a) { frames++; return render.apply(this, a); };
    const started = performance.now();
    setTimeout(() => { delete s.render; resolve((frames * 1000) / (performance.now() - started)); }, ${ms});
  })`);

/** Evaluates `expression` in the page until it is truthy (scripts/lib/page.mjs waitForTruthy); true, or false after `timeout` ms. */
export function truthy(page: Page, expression: string, timeout: number): Promise<boolean> {
  // app.ts's poll, answering false where it would throw, so the named check after it reports.
  return poll(() => page.evaluate(expression), Boolean, { timeout, every: 200, what: expression }).then(
    () => true,
    () => false,
  );
}
