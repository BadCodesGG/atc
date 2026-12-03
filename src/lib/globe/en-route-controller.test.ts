import type { Map as MapLibreMap } from "maplibre-gl";
import { describe, expect, it } from "vitest";
import { MAX_PITCH } from "./camera";
import { EN_ROUTE_MAX_PITCH } from "./en-route";
import { EnRouteController, type EnRouteHost } from "./en-route-controller";
import { HILLSHADE, TERRAIN_SOURCE } from "./map-style";

/**
 * A stand-in for the MapLibre map, as far as the controller reads and writes it: its events, its layers, sources,
 * terrain and tilt limit. `restored3D` puts it as MapLibre leaves it after a lost WebGL context is given back: the
 * style rebuilt from the snapshot taken as the context was lost, which was the 3D view's (terrain, the relief, the
 * flight's flat marks hidden, the 3D tilt limit).
 */
function fakeMap() {
  const listeners = new Map<string, Set<() => void>>();
  const layers = new Set<string>(["aircraft", "journey-aircraft", "journey-beacon"]);
  const sources = new Set<string>();
  const hidden = new Set<string>();
  const handler = () => ({ enable() {}, disable() {} });
  let terrain: unknown = null;
  let maxPitch = MAX_PITCH;
  let pitch = 40;
  let styleLoaded = true;
  const container = { style: { touchAction: "" }, addEventListener() {}, removeEventListener() {} };
  const map = {
    on(type: string, fn: () => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
      return map;
    },
    once(type: string, fn: () => void) {
      const once = () => {
        listeners.get(type)?.delete(once);
        fn();
      };
      return map.on(type, once);
    },
    off(type: string, fn: () => void) {
      listeners.get(type)?.delete(fn);
      return map;
    },
    getCanvasContainer: () => container,
    dragPan: handler(),
    dragRotate: handler(),
    touchZoomRotate: handler(),
    touchPitch: handler(),
    doubleClickZoom: handler(),
    isStyleLoaded: () => styleLoaded,
    getMaxPitch: () => maxPitch,
    setMaxPitch: (p: number) => (maxPitch = p),
    getPitch: () => pitch,
    getLayer: (id: string) => (layers.has(id) ? { id } : undefined),
    addLayer: (l: { id: string }) => layers.add(l.id),
    removeLayer: (id: string) => layers.delete(id),
    getSource: (id: string) => (sources.has(id) ? { id } : undefined),
    addSource: (id: string) => sources.add(id),
    removeSource: (id: string) => sources.delete(id),
    getTerrain: () => terrain,
    setTerrain: (t: unknown) => (terrain = t),
    setCenterClampedToGround() {},
    setSky() {},
    setPaintProperty() {},
    setLayoutProperty: (id: string, prop: string, value: string) => (value === "none" ? hidden.add(id) : hidden.delete(id)),
    triggerRepaint() {},
  };
  return {
    map: map as unknown as MapLibreMap,
    fire(type: string) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn();
    },
    /** MapLibre's restore: the snapshot's 3D style rebuilt, still loading until `style.load`. */
    restored3D() {
      layers.add(HILLSHADE);
      sources.add(TERRAIN_SOURCE);
      terrain = { source: TERRAIN_SOURCE, exaggeration: 1 };
      for (const id of ["journey-aircraft", "journey-beacon"]) hidden.add(id);
      maxPitch = EN_ROUTE_MAX_PITCH;
      pitch = 50;
      styleLoaded = false;
    },
    styleLoads() {
      styleLoaded = true;
      this.fire("style.load");
    },
    view: () => ({ terrain, terrainSource: sources.has(TERRAIN_SOURCE), hillshade: layers.has(HILLSHADE), markHidden: hidden.has("journey-aircraft"), maxPitch }),
  };
}

function controllerOn(fake: ReturnType<typeof fakeMap>): EnRouteController {
  const host: EnRouteHost = {
    map: fake.map,
    container: { clientWidth: 1280, clientHeight: 720 } as HTMLElement,
    airport: () => ({ latitude: 33.6367, longitude: -84.4281 }),
    theme: () => "light",
    place() {},
    band: () => null,
    padding: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
  };
  return new EnRouteController(host, true);
}

describe("EnRouteController, a lost WebGL context given back", () => {
  it("brings the rebuilt style to Map's flat map: the 3D view's terrain, relief and tilt limit go, the flight's flat mark shows", () => {
    const fake = fakeMap();
    const controller = controllerOn(fake);
    expect(controller.chosen).toBe("map");
    fake.restored3D();
    fake.fire("webglcontextrestored");
    fake.styleLoads();
    expect(fake.view()).toEqual({ terrain: null, terrainSource: false, hillshade: false, markHidden: false, maxPitch: MAX_PITCH });
  });

  it("does so too when the rebuilt style has loaded by the time the restore is told", () => {
    const fake = fakeMap();
    controllerOn(fake);
    fake.restored3D();
    fake.styleLoads();
    fake.fire("webglcontextrestored");
    expect(fake.view()).toEqual({ terrain: null, terrainSource: false, hillshade: false, markHidden: false, maxPitch: MAX_PITCH });
  });
});
