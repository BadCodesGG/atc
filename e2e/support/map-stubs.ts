import type { BrowserContext, Page } from "@playwright/test";
import { TILE } from "../../scripts/lib/en-route.mjs";
import { flatTerrainTiles } from "./stubs";

/**
 * The World map's own tiles, glyphs and imagery, made here (ported from scripts/smoke-map-labels.mjs, deleted in d686c9d), so the
 * sw lane needs no third-party map host and nothing depends on what the live map holds: a vector tile holds every
 * kind of name the map draws, on a grid round QUIET (elsewhere only an unnamed lake and roads), and each glyph is a block. test.ts
 * answers every sw test's map from here (its `offlineMap`); the live lane keeps the real hosts.
 */

/** Open country in Alabama, no modelled airport near it: the names alone. */
export const QUIET = { lat: 32.1, lng: -87.6 };
/** Beside Atlanta, with the fixture's traffic in view and the Handover far off. */
export const BUSY = { lat: 33.75, lng: -84.45 };

type Props = Record<string, string | number>;

/** One name in the stub tiles. */
export interface StubName {
  /** The tiles' layer that holds it. */
  layer: string;
  text: string;
  props: Props;
  /** The map's layer that draws it. */
  drawn: string;
  /** The first zoom it shows at (Infinity: never). */
  from: number;
  /** A road: a line across its tile. */
  line?: boolean;
  /** Named by its ref (a shield), not its name. */
  ref?: boolean;
}

/**
 * Every kind of name the map draws: where the tiles hold it, its text, the layer that draws it and the first zoom it
 * shows at, as src/lib/globe/map-labels.ts draws them.
 */
export const NAMES: StubName[] = [
  { layer: "place", text: "Smallcity", props: { class: "city", rank: 8 }, drawn: "places-city-small", from: 7 },
  { layer: "place", text: "Townton", props: { class: "town", rank: 9 }, drawn: "places-town", from: 8 },
  { layer: "water_name", text: "Lake Point", props: { class: "lake" }, drawn: "water-names", from: 8 },
  { layer: "transportation_name", text: "85", line: true, ref: true, props: { class: "motorway", ref: "85", network: "us-interstate" }, drawn: "road-shields", from: 8 },
  { layer: "park", text: "Great Park", props: { class: "national_park", rank: 1 }, drawn: "park-names", from: 9 },
  { layer: "aerodrome_label", text: "World Field", props: { class: "international", iata: "ZZX", icao: "KZZX" }, drawn: "airfields", from: 9 },
  { layer: "place", text: "Villageton", props: { class: "village", rank: 10 }, drawn: "places-village", from: 10 },
  { layer: "aerodrome_label", text: "Code Field", props: { class: "other", iata: "ZZY", icao: "KZZY" }, drawn: "airfields", from: 10 },
  { layer: "place", text: "Suburbia", props: { class: "suburb", rank: 11 }, drawn: "places-suburb", from: 11 },
  { layer: "aerodrome_label", text: "Roof Heliport", props: { class: "other", icao: "KZZZ" }, drawn: "airfields", from: 11 },
  { layer: "place", text: "Quarterton", props: { class: "quarter", rank: 12 }, drawn: "places-neighborhood", from: 12 },
  { layer: "park", text: "Small Park", props: { class: "state_park", rank: 5 }, drawn: "park-names", from: 12 },
  { layer: "transportation_name", text: "Main Road", line: true, props: { class: "primary" }, drawn: "road-names", from: 12 },
  { layer: "place", text: "Neighborville", props: { class: "neighbourhood", rank: 13 }, drawn: "places-neighborhood", from: 13 },
  { layer: "place", text: "Hamletton", props: { class: "hamlet", rank: 13 }, drawn: "places-hamlet", from: 13 },
  { layer: "poi", text: "City Park", props: { class: "park", subclass: "park", rank: 2 }, drawn: "city-park-names", from: 13 },
  { layer: "transportation_name", text: "Second Street", line: true, props: { class: "secondary" }, drawn: "road-names", from: 13 },
  { layer: "transportation_name", text: "Minor Lane", line: true, props: { class: "minor" }, drawn: "road-names", from: 14 },
  // A modelled airport has its chip, and is never named again as an airfield.
  { layer: "aerodrome_label", text: "Doubled Airport", props: { class: "international", iata: "ATL", icao: "KATL" }, drawn: "airfields", from: Infinity },
  { layer: "park", text: "Old District", props: { class: "historic_district", rank: 1 }, drawn: "park-names", from: Infinity },
];

/** Every layer of the labels, as map-labels.ts has them. */
export const LAYERS: string[] = [...new Set(NAMES.map((n) => n.drawn)), "water-names-along", "aircraft-labels", "journey-label", "selected-label"];

// The least of a protobuf writer that a vector tile and a glyph range need.
const varint = (n: number): Buffer => {
  const out: number[] = [];
  for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) | 128);
  return Buffer.from([...out, n]);
};
const number = (field: number, n: number): Buffer => Buffer.concat([varint(field * 8), varint(n)]);
const bytes = (field: number, body: Buffer): Buffer => Buffer.concat([varint(field * 8 + 2), varint(body.length), body]);
const text = (field: number, s: string): Buffer => bytes(field, Buffer.from(s));
const packed = (field: number, ns: number[]): Buffer => bytes(field, Buffer.concat(ns.map(varint)));
const zigzag = (n: number): number => (n < 0 ? -2 * n - 1 : 2 * n);
const EXTENT = 4096;

/** Web Mercator, 0 to 1 across the world. */
const world = ({ lat, lng }: { lat: number; lng: number }) => ({ x: (lng + 180) / 360, y: 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI) });

interface Feature {
  geometry: number[];
  type: number;
  props: Props;
}

/** A tile with the names that fall in it (each on a grid round QUIET, as far apart on screen at every tile zoom) over a little base map. */
function tile(z: number, x: number, y: number): Buffer {
  const at = world(QUIET);
  const layers: Record<string, Feature[]> = {};
  NAMES.forEach((n, i) => {
    const px = { x: ((i % 4) - 1.5) * 190, y: (Math.floor(i / 4) - 2) * 110 + (i % 4) * 26 };
    const spot = { x: (at.x * 2 ** z + px.x / 512 - x) * EXTENT, y: (at.y * 2 ** z + px.y / 512 - y) * EXTENT };
    if (spot.y < 0 || spot.y >= EXTENT || (!n.line && (spot.x < 0 || spot.x >= EXTENT))) return;
    // A road runs across the whole tile at its own height, so it is long enough to be named along.
    const geometry = n.line ? [9, zigzag(-64), zigzag(Math.round(spot.y)), 10, zigzag(EXTENT + 128), zigzag(0)] : [9, zigzag(Math.round(spot.x)), zigzag(Math.round(spot.y))];
    (layers[n.layer] ??= []).push({ geometry, type: n.line ? 2 : 1, props: n.ref ? n.props : { ...n.props, name: n.text } });
  });
  // A base map in every tile, unnamed so it adds no label: a lake (a square in the tile's middle) and seven
  // primary roads across it, so a map anywhere draws roads and water as it does live (map-first.spec.ts).
  const q = EXTENT / 4;
  (layers.water ??= []).push({ geometry: [9, zigzag(q), zigzag(q), 26, zigzag(2 * q), zigzag(0), zigzag(0), zigzag(2 * q), zigzag(-2 * q), zigzag(0), 15], type: 3, props: { class: "lake" } });
  for (const k of [1, 2, 3, 4, 5, 6, 7]) (layers.transportation ??= []).push({ geometry: [9, zigzag(-64), zigzag(k * (q / 2) - 37), 10, zigzag(EXTENT + 128), zigzag(0)], type: 2, props: { class: "primary" } });
  return Buffer.concat(
    Object.entries(layers).map(([name, features]) => {
      const keys = [...new Set(features.flatMap((f) => Object.keys(f.props)))];
      const values = [...new Set(features.flatMap((f) => Object.values(f.props)))];
      const body = features.map((f) =>
        bytes(2, Buffer.concat([packed(2, Object.entries(f.props).flatMap(([k, v]) => [keys.indexOf(k), values.indexOf(v)])), number(3, f.type), packed(4, f.geometry)])),
      );
      const value = (v: string | number) => (typeof v === "number" ? number(5, v) : text(1, v));
      return bytes(3, Buffer.concat([number(15, 2), text(1, name), ...body, ...keys.map((k) => text(3, k)), ...values.map((v) => bytes(4, value(v))), number(5, EXTENT)]));
    }),
  );
}

/** The glyphs of one range: a block for each character of the first, and none past it. */
function glyphs(stack: string, range: string): Buffer {
  const first = Number(range.split("-")[0]);
  const glyph = (id: number) => {
    const [width, height] = [10, 16];
    return bytes(3, Buffer.concat([number(1, id), bytes(2, Buffer.alloc((width + 6) * (height + 6), 200)), number(3, width), number(4, height), number(5, zigzag(1)), number(6, zigzag(-4)), number(7, 12)]));
  };
  return bytes(1, Buffer.concat([text(1, stack), text(2, range), ...(first === 0 ? Array.from({ length: 224 }, (_, i) => glyph(i + 32)) : [])]));
}

const OPEN = { "access-control-allow-origin": "*" };

/** OpenFreeMap's credit, as its TileJSON carries it, so the map's credit line reads as it does live. */
const OPENFREEMAP_CREDIT = '<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank">&copy; OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a>';

/**
 * Answers the map's third-party hosts from here: OpenFreeMap's TileJSON, tiles and glyphs, the USGS imagery, and
 * the terrain flat. On a page or a whole context (every page it opens); a route a spec adds later on its page
 * runs first, so a spec's own stub still wins.
 */
export async function stubMap(target: Page | BrowserContext): Promise<void> {
  await target.route("https://tiles.openfreemap.org/**", (r) => {
    const url = new URL(r.request().url());
    const glyph = /^\/fonts\/([^/]+)\/(\d+-\d+)\.pbf$/.exec(url.pathname);
    if (glyph) return r.fulfill({ body: glyphs(decodeURIComponent(glyph[1]), glyph[2]), contentType: "application/x-protobuf", headers: OPEN });
    const at = /\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(url.pathname);
    if (at) return r.fulfill({ body: tile(Number(at[1]), Number(at[2]), Number(at[3])), contentType: "application/x-protobuf", headers: OPEN });
    return r.fulfill({ json: { tilejson: "3.0.0", tiles: ["https://tiles.openfreemap.org/planet/stub/{z}/{x}/{y}.pbf"], minzoom: 0, maxzoom: 14, attribution: OPENFREEMAP_CREDIT }, headers: OPEN });
  });
  await target.route("https://basemap.nationalmap.gov/**", (r) => r.fulfill({ body: TILE, contentType: "image/png", headers: OPEN }));
  await flatTerrainTiles(target);
}
