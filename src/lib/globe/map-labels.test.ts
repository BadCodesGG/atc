import { expression, type ExpressionSpecification, featureFilter, type FilterSpecification, latest, type LayerSpecification } from "@maplibre/maplibre-gl-style-spec";
import { describe, expect, it } from "vitest";
import { AIRPORTS } from "../airports";
import { THEMES, type ThemeKey } from "../scene/theme";
import { DETAIL_SCALE } from "./aircraft-labels";
import { LABEL_LAYERS, LABEL_ZOOM, type LabelLayer, labelOpacities } from "./map-labels";
import { mapStyle, PALETTES, SELECTION_DIM } from "./map-style";

const KEYS = Object.keys(THEMES) as ThemeKey[];
type SymbolLayer = Extract<LayerSpecification, { type: "symbol" }>;
const layer = (key: ThemeKey, id: string) => mapStyle(key).layers.find((l) => l.id === id) as SymbolLayer;
const layout = (id: string) => layer("light", id).layout as Record<string, unknown>;
const paint = (key: ThemeKey, id: string) => layer(key, id).paint as Record<string, unknown>;
const ids = mapStyle("light").layers.map((l) => l.id);
/** In the order the style draws them, the later over the earlier and placed before it. */
const inOrder = (list: string[]) => list.every((id, i) => ids.includes(id) && (i === 0 || ids.indexOf(list[i - 1]) < ids.indexOf(id)));

type Geometry = "Point" | "LineString" | "Polygon";
const TYPE = { Point: 1, LineString: 2, Polygon: 3 } as const;
/** Whether a layer draws a feature at a zoom: MapLibre's own reading of its filter. */
const draws = (id: string, properties: Record<string, unknown>, zoom = 14, geometry: Geometry = "Point") => {
  const { minzoom = 0, filter } = layer("light", id);
  return zoom >= minzoom && (!filter || featureFilter(filter as FilterSpecification, `${id}.filter`).filter({ zoom }, { type: TYPE[geometry], properties } as never));
};
const evaluate = (value: unknown, spec: unknown, zoom: number, properties: Record<string, unknown> = {}) => {
  const e = expression.createPropertyExpression(value as ExpressionSpecification, "label", spec as never);
  if (e.result !== "success") throw new Error(e.value.map((v) => v.message).join("; "));
  return e.value.evaluate({ zoom } as never, { type: 1, properties } as never) as unknown;
};
const spec = (kind: "layout" | "paint", prop: string) => (latest[`${kind}_symbol`] as Record<string, unknown>)[prop];
/** The text a layer writes for a feature. */
const text = (id: string, properties: Record<string, unknown>, zoom = 14) => String(evaluate(layout(id)["text-field"], spec("layout", "text-field"), zoom, properties));
/** The first zoom at which it is so. */
const firstZoom = (f: (zoom: number) => boolean) => Array.from({ length: 20 }, (_, z) => z).find(f) ?? null;

const placeLayers = LABEL_LAYERS.filter((id) => id.startsWith("places-"));
const SUBJECTS = ["journey-label", "selected-label"] as const satisfies readonly LabelLayer[];
const isSubject = (id: string) => (SUBJECTS as readonly string[]).includes(id);
const opacityOf = (shown: number, id: string) => labelOpacities(shown).find(([l]) => l === id)![2];

describe("(a) the places", () => {
  const named = (cls: string, rank: number) => firstZoom((z) => placeLayers.some((id) => draws(id, { class: cls, rank, name: "X" }, z)));

  it("come in smaller as the map zooms in: cities, towns, villages, suburbs, quarters, then hamlets and neighborhoods", () => {
    const first = [["city", 5], ["town", 11], ["village", 12], ["suburb", 11], ["quarter", 11], ["hamlet", 12], ["neighbourhood", 13]] as const;
    expect(first.map(([cls, rank]) => [cls, named(cls, rank)])).toEqual([["city", 7], ["town", 8], ["village", 10], ["suburb", 11], ["quarter", 12], ["hamlet", 13], ["neighbourhood", 13]]);
    for (const cls of ["state", "country", "island", "aboriginal_lands"]) expect(named(cls, 1), cls).toBeNull();
  });

  it("leave the cities the map named already to their own layer, so none is named twice", () => {
    for (const rank of [1, 2, 3]) expect(named("city", rank)).toBeNull();
    expect(draws("places-city", { class: "city", rank: 3 })).toBe(true);
  });

  it("are ranked: the bigger place first in a layer, and the bigger kinds' layers over the smaller ones'", () => {
    expect(inOrder(["places-neighborhood", "places-hamlet", "places-suburb", "places-village", "places-town", "places-city-small", "places-city"])).toBe(true);
    for (const id of placeLayers) {
      const rank = (r: number) => evaluate(layout(id)["symbol-sort-key"], spec("layout", "symbol-sort-key"), 12, { rank: r }) as number;
      expect(rank(5), id).toBeLessThan(rank(9));
    }
  });

  it("name parks, from a park's point only and never a historic district", () => {
    const park = { class: "nature_reserve", name: "Cascade Springs" };
    expect(draws("park-names", { class: "national_park", name: "Great Smoky Mountains", rank: 1 }, 10)).toBe(true);
    expect(draws("park-names", { ...park, rank: 2 }, 10)).toBe(false);
    expect(draws("park-names", { ...park, rank: 2 }, 13)).toBe(true);
    expect(draws("park-names", park, 13, "Polygon")).toBe(false);
    expect(draws("park-names", { class: "historic_district", name: "Riverdale Historic District", rank: 1 })).toBe(false);
    expect(draws("city-park-names", { class: "park", subclass: "park", name: "Piedmont Park", rank: 2 }, 13)).toBe(true);
    expect(draws("city-park-names", { class: "park", subclass: "park", name: "Boulevard Historic District", rank: 2 }, 13)).toBe(false);
    for (const cls of ["dog_park", "shop"]) expect(draws("city-park-names", { class: cls, subclass: cls, name: "X", rank: 2 }), cls).toBe(false);
  });

  it("name lakes, which the tiles hold as a line along them in some and a point in others", () => {
    const lake = { class: "lake", name: "Lake Lanier" };
    expect(draws("water-names", lake, 10)).toBe(true);
    expect(draws("water-names-along", lake, 10, "LineString")).toBe(true);
    expect(draws("water-names-along", lake, 10)).toBe(false);
    expect(draws("water-names", lake, 10, "LineString")).toBe(false);
  });

  it("are in the language rule of the names there were: English, else the local name", () => {
    for (const id of [...placeLayers, "park-names", "city-park-names", "water-names", "water-names-along", "road-names", "airfields"]) {
      expect(text(id, { "name:en": "Vienna", name: "Wien" }), id).toBe("Vienna");
      expect(text(id, { name: "Wien" }), id).toBe("Wien");
    }
    // Where the data gives two, the first.
    expect(text("water-names-along", { "name:en": "West Point Lake;Willow Crest Lake" })).toBe("West Point Lake");
  });
});

describe("(b) the roads", () => {
  it("are numbered before they are named: motorways first, then trunk and primary roads, then names, streets last", () => {
    const shield = (cls: string) => firstZoom((z) => draws("road-shields", { class: cls, ref: "75" }, z, "LineString"));
    const named = (cls: string) => firstZoom((z) => draws("road-names", { class: cls, name: "X" }, z, "LineString"));
    expect(["motorway", "trunk", "primary"].map(shield)).toEqual([8, 10, 12]);
    expect(["motorway", "trunk", "primary", "secondary", "tertiary", "minor"].map(named)).toEqual([12, 12, 12, 13, 14, 14]);
    for (const cls of ["path", "service", "rail"]) expect(named(cls), cls).toBeNull();
  });

  it("take a number from the road, never from a junction, whose ref is its exit", () => {
    expect(draws("road-shields", { class: "motorway", subclass: "junction", ref: "244" })).toBe(false);
    expect(draws("road-shields", { class: "motorway", name: "Harry Truman Parkway" }, 14, "LineString")).toBe(false);
  });

  it("say the number as a reader would, interstates and US highways told apart, in text alone", () => {
    expect(text("road-shields", { ref: "285", network: "us-interstate" })).toBe("I-285");
    expect(text("road-shields", { ref: "19", network: "us-highway" })).toBe("US 19");
    expect(text("road-shields", { ref: "400", network: "us-state", route_1_network: "US:GA", route_1_ref: "400" })).toBe("GA 400");
    // The first route is not the one the ref names: the ref stands alone.
    expect(text("road-shields", { ref: "I 75 EXPR;I 85 EXPR", network: "road" })).toBe("I-75 EXPR");
    // A parkway's letters are no number a reader would look for ("FDR", "GSP", "M").
    for (const ref of ["FDR", "GSP", "M", "HH;NY 9A"]) expect(draws("road-shields", { class: "motorway", ref }, 14, "LineString"), ref).toBe(false);
    expect(text("road-shields", { ref: "M1" })).toBe("M1");
    expect(layout("road-shields")).not.toHaveProperty("icon-image");
  });

  it("run their names along the road, the first of two", () => {
    expect(layout("road-names")["symbol-placement"]).toBe("line");
    expect(text("road-names", { name: "Atlanta Bypass;The Perimeter" })).toBe("Atlanta Bypass");
  });

  it("have a line under every name: the streets' come in with the first of theirs", () => {
    const streets = mapStyle("light").layers.find((l) => l.id === "streets")!;
    expect(streets.minzoom).toBe(LABEL_ZOOM.streets);
    expect(LABEL_ZOOM.streets).toBe(13);
  });
});

describe("(c) the aircraft's callsigns", () => {
  const said = { label: "DAL88", detail: "Boeing 757-200 · 12,300 ft" };

  it("come from the source the aircraft are drawn from, from their own zoom, the type and height closer in", () => {
    expect(layer("light", "aircraft-labels")).toMatchObject({ source: "aircraft", minzoom: LABEL_ZOOM.callsigns });
    expect(text("aircraft-labels", said, LABEL_ZOOM.callsigns)).toBe("DAL88");
    expect(text("aircraft-labels", said, LABEL_ZOOM.details)).toBe("DAL88\nBoeing 757-200 · 12,300 ft");
    expect([LABEL_ZOOM.callsigns, LABEL_ZOOM.details]).toEqual([9, 11]);
  });

  it("are left out where they overlap, but the selected and the followed flight's always show, and the others give way to it", () => {
    expect(layout("aircraft-labels")["text-allow-overlap"]).toBeFalsy();
    for (const id of SUBJECTS) {
      expect(layout(id)["text-allow-overlap"], id).toBe(true);
      expect(layout(id)["text-ignore-placement"], id).toBeFalsy();
      expect(layer("light", id).minzoom, id).toBe(LABEL_ZOOM.callsigns);
      expect(text(id, said, LABEL_ZOOM.callsigns), id).toBe("DAL88\nBoeing 757-200 · 12,300 ft");
    }
  });

  it("fade with the aircraft they name, and with the map", () => {
    const at = (shown: number, fade: number) => evaluate(opacityOf(shown, "aircraft-labels"), spec("paint", "text-opacity"), 10, { fade }) as number;
    expect(at(1, 1)).toBe(1);
    expect(at(1, 0)).toBe(0);
    expect(at(1, 0.25)).toBeLessThan(at(1, 0.5));
    expect(at(0.5, 1)).toBe(0.5);
    expect(at(0, 1)).toBe(0);
  });

  it("fade as much as the aircraft does when the filters leave it out, and give way to every other one's", () => {
    const opacity = (p: object) => evaluate(opacityOf(1, "aircraft-labels"), spec("paint", "text-opacity"), 10, { ...p }) as number;
    expect(opacity({ fade: 0.4, muted: true })).toBeCloseTo(0.4, 6);
    // Left out by the filters while the traffic stands back from a selected flight: both fades, no root of them.
    expect(opacity({ fade: 0.4 * SELECTION_DIM.aircraft, muted: true })).toBeCloseTo(0.4 * SELECTION_DIM.aircraft, 6);
    const key = (p: object) => evaluate(layout("aircraft-labels")["symbol-sort-key"], spec("layout", "symbol-sort-key"), 10, { ...p }) as number;
    const KINDS = ["arriving", "departing", "cruise", "ground"];
    for (const muted of KINDS) for (const kind of KINDS) expect(key({ kind: muted, muted: true }), `${muted} under ${kind}`).toBeGreaterThan(key({ kind }));
  });
});

describe("(d) the airfields", () => {
  const first = (p: Record<string, unknown>) => firstZoom((z) => draws("airfields", { name: "X", ...p }, z));

  it("are named outside the modelled airports, known by either code, whose chips are their names", () => {
    for (const a of AIRPORTS) {
      expect(first({ class: "international", iata: a.code.toUpperCase(), icao: a.icao }), a.code).toBeNull();
      expect(first({ class: "international", icao: a.icao }), a.code).toBeNull();
    }
    expect(first({ iata: AIRPORTS[0].code.toUpperCase() })).toBeNull();
  });

  it("come in from a zoom where they do not crowd, an airline's airport before an airstrip or a heliport", () => {
    expect(first({ class: "international", iata: "ZZZ" })).toBe(9);
    expect(first({ class: "other", iata: "ZZZ" })).toBe(10);
    expect(first({ class: "other", icao: "KJRA" })).toBe(11);
    expect(first({ class: "other" })).toBe(11);
  });
});

describe("(e) which label wins where they compete", () => {
  it("is the one over the other: the selected or followed, the chips, the aircraft, the airfields, the places, the roads", () => {
    expect(inOrder(["road-names", "road-shields", "places-neighborhood", "places-city-small", "places-country", "places-city", "airfields", "aircraft-labels", "airport-labels", "journey-label", "selected-label"])).toBe(true);
    expect(inOrder(["road-shields", "park-names", "places-country"])).toBe(true);
    for (const id of LABEL_LAYERS) expect(layout(id)["text-ignore-placement"], id).toBeFalsy();
  });

  it("puts every label but the selected and followed flight's under the aircraft, so none hides one", () => {
    for (const id of LABEL_LAYERS) if (!isSubject(id)) expect(inOrder([id, "aircraft"]), id).toBe(true);
  });
});

const rgba = (c: string): number[] => {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c);
  if (hex) return [...hex.slice(1).map((h) => parseInt(h, 16)), 1];
  const [r, g, b, a = 1] = c.match(/[\d.]+/g)!.map(Number);
  return [r, g, b, a];
};
const over = (top: string, under: string) => {
  const [a, b] = [rgba(top), rgba(under)];
  return `rgb(${[0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).join(",")})`;
};
const luminance = (c: string) => {
  const [r, g, b] = rgba(c).slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe("(f) the labels in every theme", () => {
  it.each(KEYS)("read at 4.5:1 or more in %s, against the ground, the water, the roads and their own halo", (key) => {
    const p = PALETTES[key];
    for (const id of LABEL_LAYERS) {
      const ink = paint(key, id)["text-color"] as string;
      const halo = paint(key, id)["text-halo-color"] as string;
      expect(Object.values(p), `${id} from a token`).toContain(ink);
      expect(Object.values(p), `${id}'s halo from a token`).toContain(halo);
      expect(paint(key, id)["text-halo-width"], id).toBeGreaterThanOrEqual(1);
      // The imagery can be anything: the halo, over the brightest of it.
      const grounds = key === "satellite" ? [over(halo, "#ffffff")] : [THEMES[key].surfaces.ground, p.water, p.road, p.majorRoad, halo];
      for (const under of grounds) expect(contrast(ink, under), `${id} on ${under}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(KEYS)("still read in %s while the traffic stands back from a selected flight", (key) => {
    const p = PALETTES[key];
    const k = evaluate(opacityOf(1, "aircraft-labels"), spec("paint", "text-opacity"), 10, { fade: SELECTION_DIM.aircraft }) as number;
    const ground = key === "satellite" ? over(p.nameHalo, "#ffffff") : THEMES[key].surfaces.ground;
    const [r, g, b] = rgba(p.callsign);
    expect(contrast(over(`rgba(${r},${g},${b},${k})`, ground), ground)).toBeGreaterThanOrEqual(4.5);
  });

  it("change nothing where none shows: the names there were are as they were up to zoom 7", () => {
    expect(Math.min(...LABEL_LAYERS.map((id) => layer("light", id).minzoom ?? 0))).toBe(7);
    for (const key of KEYS) {
      for (const id of ["places-country", "places-state"]) expect(paint(key, id)["text-color"], id).toBe(PALETTES[key].label);
      const ink = (value: unknown, zoom: number) => JSON.stringify(evaluate(value, spec("paint", "text-color"), zoom));
      for (const z of [5, 6, 6.9]) expect(ink(paint(key, "places-city")["text-color"], z)).toBe(ink(PALETTES[key].label, 0));
      // Over the towns, no fainter than they are.
      expect(ink(paint(key, "places-city")["text-color"], 8)).toBe(ink(PALETTES[key].placeName, 0));
    }
  });
});

describe("(g) the labels under the Diorama", () => {
  it("fade out with the map, every one of them", () => {
    expect(labelOpacities(1).map(([id]) => id).sort()).toEqual([...LABEL_LAYERS].sort());
    for (const shown of [0, 0.4]) for (const [id, prop, value] of labelOpacities(shown)) expect(evaluate(value, spec("paint", prop), 12, { fade: 1 }), id).toBeCloseTo(shown, 6);
  });

  it("are drawn whole until the page says otherwise", () => {
    for (const [id, prop, value] of labelOpacities(1)) expect(paint("light", id)[prop], id).toEqual(value);
  });
});

describe("(c) an aircraft's two lines", () => {
  it.each(["aircraft-labels", "journey-label", "selected-label"])("%s: the name bold, the type and altitude in the regular weight and a size smaller", (id) => {
    const { sections } = evaluate(layout(id)["text-field"], spec("layout", "text-field"), 12, { label: "DAL1", detail: "A320 � Ground" }) as { sections: { text: string; fontStack: string | null; scale: number | null }[] };
    expect(sections.filter((x) => x.text.trim()).map((x) => [x.text, x.fontStack, x.scale])).toEqual([
      ["DAL1", "Noto Sans Bold", null],
      ["A320 � Ground", "Noto Sans Regular", 0.9],
    ]);
  });
});

describe("(i) the labels' size", () => {
  it("is never under 10 px, at any zoom, a second line's included", () => {
    for (const id of LABEL_LAYERS) {
      const at = (zoom: number) => evaluate(layout(id)["text-size"], spec("layout", "text-size"), zoom) as number;
      for (let z = 7; z <= 20; z++) expect(at(z), `${id} at ${z}`).toBeGreaterThanOrEqual(10);
      if (JSON.stringify(layout(id)["text-field"]).includes("font-scale")) expect(at(12) * DETAIL_SCALE, id).toBeGreaterThanOrEqual(10);
    }
  });
});
