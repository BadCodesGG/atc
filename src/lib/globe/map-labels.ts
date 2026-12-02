import type { ExpressionSpecification, FilterSpecification, LayerSpecification } from "@maplibre/maplibre-gl-style-spec";
import { AIRPORTS } from "../airports";
import { DETAIL_SCALE, NAME_PX, SUBJECT_OFFSET_PX } from "./aircraft-labels";
import type { MapPalette } from "./map-style";

/**
 * The names the World map takes on as it is zoomed in: places, parks and lakes, roads, airfields, and the
 * aircraft's callsigns. MapLibre places the layers from the top down, so a label wins over those of every layer
 * under its own: mapStyle's order is the labels' priority.
 */

export const REGULAR = ["Noto Sans Regular"];
export const BOLD = ["Noto Sans Bold"];

/** The zooms the labels come in from. Whole numbers, as MapLibre reads a text by its tile's zoom. */
export const LABEL_ZOOM = {
  smallCities: 7,
  towns: 8,
  water: 8,
  shields: 8,
  callsigns: 9,
  parks: 9,
  airfields: 9,
  villages: 10,
  trunkShields: 10,
  codedAirfields: 10,
  details: 11,
  suburbs: 11,
  everyAirfield: 11,
  roadNames: 12,
  mainShields: 12,
  /** A city quarter (OpenMapTiles class "quarter"), bigger than a neighbourhood. */
  quarters: 12,
  everyPark: 12,
  /** A neighbourhood (class "neighbourhood"), the smallest part of a city named. */
  neighborhoods: 13,
  hamlets: 13,
  cityParks: 13,
  streets: 13,
  minorStreets: 14,
} as const;

type SymbolLayer = Extract<LayerSpecification, { type: "symbol" }>;
type Expr = ExpressionSpecification;
const all = (...conditions: Expr[]) => ["all", ...conditions] as FilterSpecification;
const oneOf = (field: string, values: readonly string[]): Expr => ["in", ["get", field], ["literal", [...values]]];
const geometry = (type: "Point" | "LineString"): Expr => ["==", ["geometry-type"], type];
/** An aircraft the filters leave out (map-traffic.ts marks it `muted`). */
const MUTED: Expr = ["has", "muted"];
/** The first of what the data lists with semicolons between. */
const first = (value: Expr): Expr => ["let", "list", ["to-string", value], ["case", ["in", ";", ["var", "list"]], ["slice", ["var", "list"], 0, ["index-of", ";", ["var", "list"]]], ["var", "list"]]];

/** The names' language: English, else the local name. */
export const NAME: Expr = ["coalesce", ["get", "name:en"], ["get", "name"]];

/** Every label layer, bottom up, with how it fades (labelOpacities). */
export const LABEL_LAYERS = [
  "road-names",
  "road-shields",
  "city-park-names",
  "park-names",
  "water-names-along",
  "water-names",
  "places-neighborhood",
  "places-hamlet",
  "places-suburb",
  "places-village",
  "places-town",
  "places-city-small",
  "airfields",
  "aircraft-labels",
  "journey-label",
  "selected-label",
] as const;
export type LabelLayer = (typeof LABEL_LAYERS)[number];

/** The lines drawn under the streets' names, which go with the labels in a 3D camera. */
export const STREETS = "streets";

/**
 * How strongly each label layer shows with `shown` of the map in view over the Diorama (0 to 1). A callsign
 * fades with its aircraft, by the root of its fade, so it still reads while the traffic stands back from a
 * selected flight (SELECTION_DIM); one the filters leave out fades just as its aircraft does.
 */
export function labelOpacities(shown: number): [LabelLayer, "text-opacity", number | Expr][] {
  return LABEL_LAYERS.map((id) => {
    if (id === "aircraft-labels") return [id, "text-opacity", ["*", shown, ["case", MUTED, ["get", "fade"], ["sqrt", ["coalesce", ["get", "fade"], 1]]]]];
    if (id === "selected-label") return [id, "text-opacity", ["*", shown, ["case", ["to-boolean", ["get", "lost"]], 0.7, 1]]];
    return [id, "text-opacity", shown];
  });
}

const OPACITY = Object.fromEntries(labelOpacities(1).map(([id, , value]) => [id, value])) as Record<LabelLayer, number | Expr>;

interface Label {
  id: LabelLayer;
  source: string;
  sourceLayer?: string;
  filter?: FilterSpecification;
  minzoom: number;
  layout: SymbolLayer["layout"];
  ink: string;
}

function label({ id, source, sourceLayer, filter, minzoom, layout, ink }: Label, p: MapPalette): SymbolLayer {
  return {
    id,
    type: "symbol",
    source,
    ...(sourceLayer && { "source-layer": sourceLayer }),
    ...(filter && { filter }),
    minzoom,
    layout: { "text-font": REGULAR, "text-max-width": 8, ...layout },
    paint: { "text-color": ink, "text-halo-color": p.nameHalo, "text-halo-width": 1.4, "text-opacity": OPACITY[id] },
  };
}

const TILES = { source: "openfreemap" };
const byRank: Expr = ["coalesce", ["get", "rank"], 99];

/** The lines of the streets too small for the map's own roads, drawn from where their names begin. */
export function streetsLayer(p: MapPalette): LayerSpecification {
  return {
    id: STREETS,
    type: "line",
    ...TILES,
    "source-layer": "transportation",
    minzoom: LABEL_ZOOM.streets,
    filter: all(["any", ["==", ["get", "class"], "secondary"], ["all", [">=", ["zoom"], LABEL_ZOOM.minorStreets], oneOf("class", ["tertiary", "minor"])]]),
    paint: { "line-color": p.road, "line-width": ["interpolate", ["exponential", 1.6], ["zoom"], LABEL_ZOOM.streets, 0.8, 16, 4] },
  };
}

const MOTORWAYS = ["motorway"];
const TRUNKS = [...MOTORWAYS, "trunk"];
const MAIN = [...TRUNKS, "primary"];

/**
 * A road's number in words: its network's own prefix where it has one ("I-85", "US 19", "GA 400"), else as the
 * data gives it. Text only: no sign of any agency's is drawn.
 */
const SHIELD: Expr = [
  "let",
  "ref",
  first(["get", "ref"]),
  "network",
  ["to-string", ["get", "route_1_network"]],
  [
    "case",
    ["==", ["get", "network"], "us-interstate"],
    ["concat", "I-", ["var", "ref"]],
    ["==", ["get", "network"], "us-highway"],
    ["concat", "US ", ["var", "ref"]],
    ["all", ["==", ["get", "network"], "us-state"], ["==", ["length", ["var", "network"]], 5], ["==", ["get", "route_1_ref"], ["var", "ref"]]],
    ["concat", ["slice", ["var", "network"], 3], " ", ["var", "ref"]],
    ["==", ["slice", ["var", "ref"], 0, 2], "I "],
    ["concat", "I-", ["slice", ["var", "ref"], 2]],
    ["var", "ref"],
  ],
];
/** Whether the ref a road is drawn by has a number in it: a parkway's letters alone ("FDR", "M") say nothing to a reader. */
const NUMBERED: Expr = ["any", ...Array.from("0123456789", (d): Expr => ["in", d, first(["get", "ref"])])];

function roads(p: MapPalette): LayerSpecification[] {
  const names = (zoom: number, classes: readonly string[]): Expr => ["all", [">=", ["zoom"], zoom], oneOf("class", classes)];
  return [
    label(
      {
        id: "road-names",
        ...TILES,
        sourceLayer: "transportation_name",
        filter: all(geometry("LineString"), ["any", oneOf("class", MAIN), names(LABEL_ZOOM.streets, ["secondary"]), names(LABEL_ZOOM.minorStreets, ["tertiary", "minor"])]),
        minzoom: LABEL_ZOOM.roadNames,
        layout: {
          "text-field": first(NAME),
          "text-size": ["interpolate", ["linear"], ["zoom"], 12, 10.5, 16, 12.5],
          "symbol-placement": "line",
          "symbol-spacing": 400,
          "text-max-angle": 30,
          "text-padding": 6,
          "symbol-sort-key": ["match", ["get", "class"], "motorway", 0, "trunk", 1, "primary", 2, "secondary", 3, 4],
        },
        ink: p.roadName,
      },
      p,
    ),
    label(
      {
        id: "road-shields",
        ...TILES,
        sourceLayer: "transportation_name",
        filter: all(geometry("LineString"), NUMBERED, ["any", oneOf("class", MOTORWAYS), names(LABEL_ZOOM.trunkShields, TRUNKS), names(LABEL_ZOOM.mainShields, MAIN)]),
        minzoom: LABEL_ZOOM.shields,
        layout: {
          "text-field": SHIELD,
          "text-font": BOLD,
          "text-size": 10.5,
          "symbol-placement": "line",
          "symbol-spacing": 350,
          "text-rotation-alignment": "viewport",
          "text-pitch-alignment": "viewport",
          "text-padding": 14,
          "symbol-sort-key": ["match", ["get", "network"], "us-interstate", 0, "us-highway", 1, 2],
        },
        ink: p.roadName,
      },
      p,
    ),
  ];
}

/** What the tiles' park layer holds that a reader would not call a park. */
const NOT_PARKS = ["historic_district", "historic_site", "historic", "aboriginal_lands", "marine", "sustainable"];

function nature(p: MapPalette): LayerSpecification[] {
  const park = { "text-field": first(NAME), "text-size": 10.5, "text-padding": 10, "symbol-sort-key": byRank } satisfies SymbolLayer["layout"];
  const water = { "text-field": first(NAME), "text-size": 10.5, "text-letter-spacing": 0.06, "text-padding": 8 } satisfies SymbolLayer["layout"];
  return [
    label(
      { id: "city-park-names", ...TILES, sourceLayer: "poi", filter: all(["==", ["get", "class"], "park"], ["==", ["get", "subclass"], "park"], ["<=", byRank, 20], ["!", ["in", "Historic District", ["to-string", NAME]]]), minzoom: LABEL_ZOOM.cityParks, layout: park, ink: p.parkName },
      p,
    ),
    // A park's polygon has its name as well: from its point alone, so it is named once.
    label(
      { id: "park-names", ...TILES, sourceLayer: "park", filter: all(geometry("Point"), ["!", oneOf("class", NOT_PARKS)], ["any", ["<=", byRank, 1], [">=", ["zoom"], LABEL_ZOOM.everyPark]]), minzoom: LABEL_ZOOM.parks, layout: park, ink: p.parkName },
      p,
    ),
    label(
      { id: "water-names-along", ...TILES, sourceLayer: "water_name", filter: all(geometry("LineString")), minzoom: LABEL_ZOOM.water, layout: { ...water, "symbol-placement": "line", "symbol-spacing": 500 }, ink: p.waterName },
      p,
    ),
    label({ id: "water-names", ...TILES, sourceLayer: "water_name", filter: all(geometry("Point")), minzoom: LABEL_ZOOM.water, layout: water, ink: p.waterName }, p),
  ];
}

function places(p: MapPalette): LayerSpecification[] {
  const of = (id: LabelLayer, minzoom: number, filter: FilterSpecification, size: number, padding: number, upper = false) =>
    label(
      {
        id,
        ...TILES,
        sourceLayer: "place",
        filter,
        minzoom,
        layout: { "text-field": NAME, "text-size": size, "text-padding": padding, "symbol-sort-key": byRank, "text-letter-spacing": upper ? 0.08 : 0.02, ...(upper && { "text-transform": "uppercase" }) },
        ink: upper ? p.districtName : p.placeName,
      },
      p,
    );
  const cls = (name: string): Expr => ["==", ["get", "class"], name];
  return [
    of("places-neighborhood", LABEL_ZOOM.quarters, all(["any", cls("quarter"), ["all", [">=", ["zoom"], LABEL_ZOOM.neighborhoods], cls("neighbourhood")]]), 10, 14, true),
    of("places-hamlet", LABEL_ZOOM.hamlets, all(cls("hamlet")), 10.5, 14),
    of("places-suburb", LABEL_ZOOM.suburbs, all(cls("suburb")), 10, 12, true),
    of("places-village", LABEL_ZOOM.villages, all(cls("village")), 10.5, 14),
    of("places-town", LABEL_ZOOM.towns, all(cls("town")), 11, 12),
    of("places-city-small", LABEL_ZOOM.smallCities, all(cls("city"), [">", ["get", "rank"], 3]), 11, 10),
  ];
}

/** The labels under the names the map had already (countries, states, the larger cities), bottom up. */
export const groundLabels = (p: MapPalette): LayerSpecification[] => [...roads(p), ...nature(p), ...places(p)];

const MODELLED_IATA = AIRPORTS.map((a) => a.code.toUpperCase());
const MODELLED_ICAO = AIRPORTS.map((a) => a.icao);

/** Whether an airfield has an IATA code. */
const CODED: Expr = ["!=", ["coalesce", ["get", "iata"], ""], ""];

/** The airfields and heliports outside the modelled airports, which have their chips. */
export function airfieldsLayer(p: MapPalette): LayerSpecification {
  return label(
    {
      id: "airfields",
      ...TILES,
      sourceLayer: "aerodrome_label",
      filter: all(
        ["!", oneOf("iata", MODELLED_IATA)],
        ["!", oneOf("icao", MODELLED_ICAO)],
        ["any", ["==", ["get", "class"], "international"], ["all", [">=", ["zoom"], LABEL_ZOOM.codedAirfields], CODED], [">=", ["zoom"], LABEL_ZOOM.everyAirfield]],
      ),
      minzoom: LABEL_ZOOM.airfields,
      layout: {
        "text-field": first(NAME),
        "text-size": 10.5,
        "text-max-width": 9,
        "text-padding": 8,
        "symbol-sort-key": ["case", ["==", ["get", "class"], "international"], 0, CODED, 1, 2],
      },
      ink: p.airfieldName,
    },
    p,
  );
}

const SAID: Expr = ["format", ["coalesce", ["get", "label"], ""], { "text-font": ["literal", BOLD] }, "\n", {}, ["coalesce", ["get", "detail"], ""], { "text-font": ["literal", REGULAR], "font-scale": DETAIL_SCALE }];

/** Every aircraft's callsign, from the aircraft's own source, beside it and under every aircraft drawn. */
export function aircraftLabelsLayer(p: MapPalette): LayerSpecification {
  return label(
    {
      id: "aircraft-labels",
      source: "aircraft",
      filter: all(["has", "label"]),
      minzoom: LABEL_ZOOM.callsigns,
      layout: {
        "text-field": ["step", ["zoom"], ["get", "label"], LABEL_ZOOM.details, SAID],
        "text-font": BOLD,
        "text-size": NAME_PX,
        "text-anchor": "left",
        "text-justify": "left",
        "text-offset": [1.1, 0],
        "text-max-width": 40,
        "text-padding": 3,
        // Those coming and going first, then those passing over, then the ground's, and last those the filters leave out.
        "symbol-sort-key": ["case", MUTED, 3, ["match", ["get", "kind"], "ground", 2, "cruise", 1, 0]],
      },
      ink: p.callsign,
    },
    p,
  );
}

/** The followed flight's label and the selected one's, over everything: always drawn, on the side clearSide picked. */
export function subjectLabelLayers(p: MapPalette): LayerSpecification[] {
  const of = (id: LabelLayer, source: string, ink: string) =>
    label(
      {
        id,
        source,
        filter: all(["==", ["get", "part"], "aircraft"], ["has", "label"]),
        minzoom: LABEL_ZOOM.callsigns,
        layout: {
          "text-field": SAID,
          "text-size": NAME_PX,
          "text-anchor": ["match", ["get", "side"], "left", "right", "below", "top", "above", "bottom", "left"],
          "text-justify": "auto",
          "text-radial-offset": SUBJECT_OFFSET_PX / NAME_PX,
          "text-max-width": 40,
          "text-padding": 3,
          "text-allow-overlap": true,
        },
        ink,
      },
      p,
    );
  return [of("journey-label", "journey", p.dot), of("selected-label", "selected", p.selected)];
}
