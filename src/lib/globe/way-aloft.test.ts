import type { Map as MapLibreMap } from "maplibre-gl";
import { describe, expect, it, vi } from "vitest";
import { GROUND_LINES, WayAloftControl } from "./way-aloft";
import { WAY_ALOFT_LAYER } from "./way-aloft-layer";

/** A map with the way left's ground lines, recording the layers added and each line's visibility. */
function fakeMap() {
  const layers = new Map<string, unknown>(GROUND_LINES.map((id) => [id, {}]));
  const visibility = new Map<string, string>();
  const map = {
    getLayer: (id: string) => layers.get(id),
    addLayer: vi.fn((layer: { id: string }) => layers.set(layer.id, layer)),
    removeLayer: vi.fn((id: string) => layers.delete(id)),
    setLayoutProperty: (id: string, _key: string, value: string) => visibility.set(id, value),
  };
  return { map: map as unknown as MapLibreMap, layers, visibility, fake: map };
}

const way = { climbOut: [], left: [[-83, 34.2, 8839], [-81, 35, 1500]], approach: [] } as unknown as Parameters<WayAloftControl["draw"]>[0]["way"];
const frame = (in3D: boolean) => ({ in3D, theme: "light" as const, opacity: 1, way });

describe("WayAloftControl", () => {
  it("draws the way left in the air in a 3D camera, the ground lines hidden, and gives it back to them on Map", async () => {
    const { map, layers, visibility } = fakeMap();
    const control = new WayAloftControl(map);
    control.draw(frame(true));
    // The layer loads on the first 3D frame; until then the ground lines draw it.
    await vi.waitFor(() => {
      control.draw(frame(true));
      expect(layers.has(WAY_ALOFT_LAYER)).toBe(true);
    });
    expect(GROUND_LINES.map((id) => visibility.get(id))).toEqual(["none", "none", "none"]);
    expect((layers.get(WAY_ALOFT_LAYER) as { way: unknown }).way).toBe(way);
    control.draw(frame(false));
    expect(layers.has(WAY_ALOFT_LAYER)).toBe(false);
    expect(GROUND_LINES.map((id) => visibility.get(id))).toEqual(["visible", "visible", "visible"]);
  });

  it("leaves the ground lines to draw it once the layer cannot be added", async () => {
    const { map, layers, visibility, fake } = fakeMap();
    fake.addLayer.mockImplementation(() => {
      throw new Error("no");
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const control = new WayAloftControl(map);
    await vi.waitFor(() => {
      control.draw(frame(true));
      expect(fake.addLayer).toHaveBeenCalled();
    });
    control.draw(frame(true));
    expect(fake.addLayer).toHaveBeenCalledTimes(1);
    expect(layers.has(WAY_ALOFT_LAYER)).toBe(false);
    expect(GROUND_LINES.map((id) => visibility.get(id))).toEqual(["visible", "visible", "visible"]);
    warn.mockRestore();
  });

  it("does nothing before the style has the way left's lines", () => {
    const { map, layers, fake } = fakeMap();
    for (const id of GROUND_LINES) layers.delete(id);
    new WayAloftControl(map).draw(frame(true));
    expect(fake.addLayer).not.toHaveBeenCalled();
  });
});
