import type { Map as MapLibreMap } from "maplibre-gl";
import type { WayAloft as Way } from "../journey-aloft";
import type { ThemeKey } from "../scene/theme";
import type { WayAloftLayer } from "./way-aloft-layer";

/** The map's own lines for the way left, on the ground: hidden while the way is drawn in the air. */
export const GROUND_LINES = ["journey-left", "journey-procedure", "journey-procedure-casing"] as const;

/** What the way left in the air is drawn with this frame. */
export interface AloftFrame {
  /** Whether a 3D camera is on, where the way left is drawn in the air. */
  in3D: boolean;
  theme: ThemeKey;
  /** The followed flight's opacity, 0 to 1: it gives way as the destination's Diorama comes in. */
  opacity: number;
  way: Way | null;
}

/**
 * The way left drawn in the air in a 3D camera (way-aloft-layer.ts, docs/adr/0002-en-route-custom-layer.md), in place
 * of the map's own lines for it on the ground, which Side, looking level, would not see. Its layer is loaded on the
 * first 3D frame and added under the aircraft's; on Map, or once it has failed to load or draw, the map's lines draw
 * the way left as before.
 */
export class WayAloftControl {
  private layer: WayAloftLayer | null = null;
  private loading = false;
  private failed = false;
  /** The theme it was last coloured for, and whether the ground lines are hidden for it; null when the style is fresh. */
  private theme: ThemeKey | null = null;
  private aloft: boolean | null = null;

  constructor(private readonly map: MapLibreMap) {}

  /** Draws this frame's way left, in the air or on the ground. */
  draw({ in3D, theme, opacity, way }: AloftFrame): void {
    const map = this.map;
    if (!map.getLayer(GROUND_LINES[0])) return;
    const on = in3D && !this.failed;
    if (on && !this.layer && !this.loading) this.load();
    const layer = this.layer;
    let drawn = !!layer && !!map.getLayer(layer.id);
    if (layer && on && !drawn) {
      try {
        map.addLayer(layer, map.getLayer(layer.under) ? layer.under : undefined);
        drawn = true;
      } catch (error) {
        console.warn("atc: the way left in the air failed to start", error);
        this.failed = true;
      }
    } else if (layer && !on && drawn) {
      map.removeLayer(layer.id);
      drawn = false;
    }
    if (layer && drawn) {
      if (this.theme !== theme) {
        this.theme = theme;
        layer.setTheme(theme);
      }
      layer.setOpacity(opacity);
      layer.setWay(way);
    }
    if (drawn !== this.aloft) {
      this.aloft = drawn;
      for (const id of GROUND_LINES) map.setLayoutProperty(id, "visibility", drawn ? "none" : "visible");
    }
  }

  /** A fresh style: its lines and layers are new, so the next frame sets them all again. */
  forget(): void {
    this.aloft = null;
    this.theme = null;
  }

  private load(): void {
    this.loading = true;
    void import("./way-aloft-layer")
      .then(({ WayAloftLayer }) => {
        this.layer = new WayAloftLayer(() => (this.failed = true));
      })
      .catch((error: unknown) => {
        console.warn("atc: the way left in the air failed to load", error);
        this.failed = true;
      })
      .finally(() => (this.loading = false));
  }
}
