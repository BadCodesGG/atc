/**
 * Smoke checks for the World map's labels: each kind is drawn from its own zoom and not before it, a modelled
 * airport's name is not doubled by an airfield's, aircraft carry their callsigns close in and follow the filters,
 * the selected and the followed flight's labels are always drawn, a tap on a callsign goes through it, and none
 * shows over the Diorama or in the En-route view's 3D cameras. On the frozen fixture's traffic, with the map's
 * tiles and glyphs made here, so no network is needed and nothing depends on what the live map holds. On its own,
 * against a server already running:
 *
 *   SMOKE_URL=http://localhost:3144 node scripts/smoke-map-labels.mjs
 */

import { launchChrome } from "./lib/chrome.mjs";
import { CALLSIGN, flatTerrain, HEX, STATE, TILE } from "./lib/en-route.mjs";
import { GLOBE, selectOnMap, sleep, waitForTruthy } from "./lib/page.mjs";

/** Open country in Alabama, no modelled airport near it: the names alone. */
const QUIET = { lat: 32.1, lng: -87.6 };
/** Beside Atlanta, with the fixture's traffic in view and the Handover far off. */
const BUSY = { lat: 33.75, lng: -84.45 };

/**
 * Every kind of name the map draws: where the tiles hold it, its text, the layer that draws it and the first zoom it
 * shows at, as the ticket's table has them. `near` is a fixed point; the rest are put out on a grid on screen.
 */
const NAMES = [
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
const ZOOMS = [6, 7, 8, 9, 10, 11, 12, 13, 14];
/** Every layer of the labels, as map-labels.ts has them. */
const LAYERS = [...new Set(NAMES.map((n) => n.drawn)), "water-names-along", "aircraft-labels", "journey-label", "selected-label"];

// The least of a protobuf writer that a vector tile and a glyph range need.
const varint = (n) => {
  const out = [];
  for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) | 128);
  return Buffer.from([...out, n]);
};
const number = (field, n) => Buffer.concat([varint(field * 8), varint(n)]);
const bytes = (field, body) => Buffer.concat([varint(field * 8 + 2), varint(body.length), body]);
const text = (field, s) => bytes(field, Buffer.from(s));
const packed = (field, ns) => bytes(field, Buffer.concat(ns.map(varint)));
const zigzag = (n) => (n < 0 ? -2 * n - 1 : 2 * n);
const EXTENT = 4096;

/** Web Mercator, 0 to 1 across the world. */
const world = ({ lat, lng }) => ({ x: (lng + 180) / 360, y: 0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI) });

/** A tile with the names that fall in it: each on a grid round QUIET, as far apart on screen at every tile zoom. */
function tile(z, x, y) {
  const at = world(QUIET);
  const layers = {};
  NAMES.forEach((n, i) => {
    const px = { x: ((i % 4) - 1.5) * 190, y: (Math.floor(i / 4) - 2) * 110 + (i % 4) * 26 };
    const spot = { x: (at.x * 2 ** z + px.x / 512 - x) * EXTENT, y: (at.y * 2 ** z + px.y / 512 - y) * EXTENT };
    if (spot.y < 0 || spot.y >= EXTENT || (!n.line && (spot.x < 0 || spot.x >= EXTENT))) return;
    // A road runs across the whole tile at its own height, so it is long enough to be named along.
    const geometry = n.line ? [9, zigzag(-64), zigzag(Math.round(spot.y)), 10, zigzag(EXTENT + 128), zigzag(0)] : [9, zigzag(Math.round(spot.x)), zigzag(Math.round(spot.y))];
    (layers[n.layer] ??= []).push({ geometry, type: n.line ? 2 : 1, props: n.ref ? n.props : { ...n.props, name: n.text } });
  });
  return Buffer.concat(
    Object.entries(layers).map(([name, features]) => {
      const keys = [...new Set(features.flatMap((f) => Object.keys(f.props)))];
      const values = [...new Set(features.flatMap((f) => Object.values(f.props)))];
      const body = features.map((f) =>
        bytes(2, Buffer.concat([packed(2, Object.entries(f.props).flatMap(([k, v]) => [keys.indexOf(k), values.indexOf(v)])), number(3, f.type), packed(4, f.geometry)])),
      );
      const value = (v) => (typeof v === "number" ? number(5, v) : text(1, v));
      return bytes(3, Buffer.concat([number(15, 2), text(1, name), ...body, ...keys.map((k) => text(3, k)), ...values.map((v) => bytes(4, value(v))), number(5, EXTENT)]));
    }),
  );
}

/** The glyphs of one range: a block for each character of the first, and none past it. */
function glyphs(stack, range) {
  const first = Number(range.split("-")[0]);
  const glyph = (id) => {
    const [width, height] = [10, 16];
    return bytes(3, Buffer.concat([number(1, id), bytes(2, Buffer.alloc((width + 6) * (height + 6), 200)), number(3, width), number(4, height), number(5, zigzag(1)), number(6, zigzag(-4)), number(7, 12)]));
  };
  return bytes(1, Buffer.concat([text(1, stack), text(2, range), ...(first === 0 ? Array.from({ length: 224 }, (_, i) => glyph(i + 32)) : [])]));
}

const OPEN = { "access-control-allow-origin": "*" };
/** Answers the map's own requests from here: its tiles, glyphs and imagery. */
async function stubMap(page) {
  await page.route("https://tiles.openfreemap.org/**", (r) => {
    const url = new URL(r.request().url());
    const glyph = /^\/fonts\/([^/]+)\/(\d+-\d+)\.pbf$/.exec(url.pathname);
    if (glyph) return r.fulfill({ body: glyphs(decodeURIComponent(glyph[1]), glyph[2]), contentType: "application/x-protobuf", headers: OPEN });
    const at = /\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(url.pathname);
    if (at) return r.fulfill({ body: tile(...at.slice(1).map(Number)), contentType: "application/x-protobuf", headers: OPEN });
    return r.fulfill({ json: { tilejson: "3.0.0", tiles: ["https://tiles.openfreemap.org/planet/stub/{z}/{x}/{y}.pbf"], minzoom: 0, maxzoom: 14 }, headers: OPEN });
  });
  await page.route("https://basemap.nationalmap.gov/**", (r) => r.fulfill({ body: TILE, contentType: "image/png", headers: OPEN }));
  await flatTerrain(page);
}

/** What the label layers have on screen now: each layer's texts or callsigns, with the layer it is in. */
const SHOWN = `(() => {
  const g = ${GLOBE};
  const layers = ${JSON.stringify(LAYERS)}.filter((id) => g.map.getLayer(id));
  return g.map.queryRenderedFeatures({ layers }).map((f) => ({ layer: f.layer.id, text: f.properties.name ?? f.properties.label ?? f.properties.ref, detail: f.properties.detail ?? "", id: f.properties.id ?? null }));
})()`;
const shown = (page) => page.evaluate(SHOWN);

/** Moves the map there and waits until its tiles are in and its labels placed. */
async function go(page, { lat, lng }, zoom) {
  await page.evaluate(`(${GLOBE}).map.jumpTo({ center: [${lng}, ${lat}], zoom: ${zoom} })`);
  await waitForTruthy(page, `(${GLOBE}).map.areTilesLoaded()`, 20_000).catch(() => {});
  await sleep(1_500);
}

/** Reads the labels until `ok` holds of them, or ten seconds pass; answers the last read. */
async function until(page, ok) {
  let seen = await shown(page);
  for (let i = 0; i < 20 && !ok(seen); i++) {
    await sleep(500);
    seen = await shown(page);
  }
  return seen;
}

const of = (seen, layer) => seen.filter((f) => f.layer === layer);

export async function mapLabelChecks({ browser, base, check }) {
  const problems = [];
  const open = async (viewport, query, { lat, lng }, zoom, setup = async () => {}) => {
    const page = await browser.newPage({ viewport });
    page.on("pageerror", (e) => problems.push(String(e)));
    page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
    await stubMap(page);
    await setup(page);
    await page.goto(`${base}/?fixture=1&fps=hold${query}#map=${zoom}/${lat}/${lng}`);
    await page.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
    await waitForTruthy(page, `!!(${GLOBE})?.map.isStyleLoaded()`, 60_000);
    return page;
  };
  const desktop = { width: 1440, height: 900 };

  // (a) (b) (d) Every name at every zoom: there from its own zoom up, and not before it.
  let page = await open(desktop, "", QUIET, 6);
  for (const zoom of ZOOMS) {
    await go(page, QUIET, zoom + 0.05);
    const want = NAMES.filter((n) => zoom >= n.from).map((n) => `${n.drawn}: ${n.text}`);
    const got = (seen) => new Set(seen.map((f) => `${f.layer}: ${f.text}`));
    const seen = got(await until(page, (s) => want.every((w) => got(s).has(w))));
    const missing = want.filter((w) => !seen.has(w));
    const early = NAMES.filter((n) => zoom < n.from).map((n) => `${n.drawn}: ${n.text}`).filter((w) => seen.has(w));
    check(`labels: at zoom ${zoom} the map names what it should (${want.length}) and nothing sooner than its zoom`, missing.length === 0 && early.length === 0, JSON.stringify({ missing, early }));
  }
  await page.close();

  // (c) Callsigns over traffic.
  page = await open(desktop, "", BUSY, 8.5);
  await waitForTruthy(page, `(${GLOBE}).drawn.length > 0`, 60_000);
  await go(page, BUSY, 8.6);
  check("labels: below zoom 9 no aircraft has its callsign on the map", of(await shown(page), "aircraft-labels").length === 0);
  await go(page, BUSY, 10.2);
  const labelled = of(await until(page, (s) => of(s, "aircraft-labels").length > 0), "aircraft-labels");
  const names = await page.evaluate(`Object.fromEntries((${GLOBE}).drawn.map((f) => [f.properties.id, f.properties.label ?? null]))`);
  check("labels: from zoom 9 aircraft have their callsigns, each its own, one label an aircraft", labelled.length > 3 && labelled.every((f) => f.text && names[f.id] === f.text) && new Set(labelled.map((f) => f.id)).size === labelled.length, `${labelled.length} drawn`);
  const boxes = await page.evaluate(`(${GLOBE}).map.getStyle().layers.findIndex((l) => l.id === "aircraft-labels") < (${GLOBE}).map.getStyle().layers.findIndex((l) => l.id === "aircraft")`);
  check("labels: the callsigns are drawn under the aircraft, so none is hidden by a name", boxes);

  // The selected flight's label: always, over whatever is there, whichever aircraft it is.
  const ids = labelled.slice(0, 5).map((f) => f.id);
  const crowd = await page.evaluate(`(${GLOBE}).drawn.filter((f) => !${JSON.stringify(ids)}.includes(f.properties.id)).slice(0, 4).map((f) => ({ id: f.properties.id, at: f.geometry.coordinates }))`);
  const missed = [];
  const twice = [];
  for (const { id, at } of [...ids.map((x) => ({ id: x })), ...crowd]) {
    const [lng, lat] = at ?? (await page.evaluate(`(${GLOBE}).drawn.find((f) => f.properties.id === "${id}").geometry.coordinates`));
    await page.evaluate(`(() => { const g = ${GLOBE}; g.select("${id}"); g.map.jumpTo({ center: [${lng}, ${lat}], zoom: 9.5 }); })()`);
    const s = await until(page, (x) => of(x, "selected-label").length === 1 && !of(x, "aircraft-labels").some((f) => f.id === id));
    if (of(s, "selected-label").length !== 1) missed.push(id);
    if (of(s, "aircraft-labels").some((f) => f.id === id)) twice.push(id);
  }
  check("labels: the selected aircraft's label is always drawn, for aircraft labelled or crowded out before", missed.length === 0 && crowd.length > 0, JSON.stringify({ missed, tried: ids.length + crowd.length }));
  check("labels: and only once, by the selection", twice.length === 0, JSON.stringify(twice));
  await go(page, BUSY, 8.6);
  check("labels: below zoom 9 the selected flight has none either", of(await shown(page), "selected-label").length === 0);

  // Filters: an aircraft left out loses its label as it fades.
  await page.evaluate(`(${GLOBE}).select(null)`);
  await go(page, BUSY, 10.2);
  await until(page, (s) => of(s, "aircraft-labels").length > 0);
  await page.evaluate(`(() => { const g = ${GLOBE}; window.__filters = g.filters; g.setFilters({ ...g.filters, airlines: ["NOSUCH"] }); })()`);
  const left = of(await until(page, (s) => of(s, "aircraft-labels").length === 0), "aircraft-labels");
  const muted = await page.evaluate(`(${GLOBE}).drawn.filter((f) => f.properties.muted).length`);
  check("labels: an aircraft the filters leave out has no callsign", muted > 0 && left.length === 0, `${muted} left out, ${left.length} labelled`);
  await page.evaluate(`(${GLOBE}).setFilters(window.__filters)`);

  // (e) A tap on a callsign goes through it; one on its aircraft still picks it.
  // The fixture's traffic flies on from when the page opened, so where each aircraft is by now depends on how long
  // the steps above took. The aircraft clicked next must itself be well inside the map, not only its callsign: one
  // at the edge flies off it before selectOnMap clicks. The one nearest the middle has the most room. ROOM is
  // about the most an aircraft was seen to move here on a loaded machine before its last click (some 125 px),
  // with margin; the desktop map leaves a wide field inside it.
  await go(page, BUSY, 11.2);
  await until(page, (s) => of(s, "aircraft-labels").length > 0);
  const spot = await page.evaluate(`(() => {
    const g = ${GLOBE};
    const box = g.map.getContainer().getBoundingClientRect();
    const all = g.drawn.map((f) => ({ id: f.properties.id, ...g.map.project(f.geometry.coordinates) }));
    const ROOM = 200;
    const onCanvas = (p) => document.elementFromPoint(box.left + p.x, box.top + p.y)?.tagName === "CANVAS";
    const inside = (p) => p.x >= ROOM && p.x <= box.width - ROOM && p.y >= ROOM && p.y <= box.height - ROOM && onCanvas(p);
    const fromMiddle = (p) => Math.hypot(p.x - box.width / 2, p.y - box.height / 2);
    const candidates = [];
    for (const f of g.map.queryRenderedFeatures({ layers: ["aircraft-labels"] })) {
      const me = all.find((a) => a.id === f.properties.id);
      if (!me || !inside(me)) continue;
      const at = { x: me.x + 34, y: me.y };
      if (onCanvas(at) && all.every((a) => Math.hypot(a.x - at.x, a.y - at.y) > 24) && g.map.queryRenderedFeatures([at.x, at.y], { layers: ["aircraft-labels"] }).some((x) => x.properties.id === me.id)) candidates.push({ id: me.id, x: box.left + at.x, y: box.top + at.y, fromMiddle: fromMiddle(me) });
    }
    const best = candidates.sort((a, b) => a.fromMiddle - b.fromMiddle)[0];
    return best ? { id: best.id, x: best.x, y: best.y } : null;
  })()`);
  if (spot) await page.mouse.click(spot.x, spot.y);
  await sleep(800);
  check("labels: a click on a callsign goes through it and selects nothing", !!spot && (await page.evaluate(`(${GLOBE}).selectedId`)) === null, JSON.stringify(spot));
  if (spot) await selectOnMap(page, spot.id);
  check("labels: a click on that callsign's aircraft selects it", !!spot && (await page.evaluate(`(${GLOBE}).selectedId`)) === spot.id);
  await page.evaluate(`(${GLOBE}).select(null)`);

  // (g) None over the Diorama: every layer's opacity goes with the Handover, as the chips' does.
  await page.evaluate(`(${GLOBE}).map.jumpTo({ center: [-84.4277, 33.6407], zoom: 15.5, pitch: 45 })`);
  const opacities = `(() => { const g = ${GLOBE}; const chip = g.map.getPaintProperty("airport-labels", "text-opacity"); return { reveal: g.reveal, chip, labels: Object.fromEntries(${JSON.stringify(LAYERS)}.map((id) => { const v = g.map.getPaintProperty(id, "text-opacity"); return [id, Array.isArray(v) ? v[1] : v]; })) }; })()`;
  const over = await waitForTruthy(page, `(${GLOBE}).reveal === 1`, 20_000).then(() => true, () => false);
  const o = await page.evaluate(opacities);
  check("labels: over the Diorama none shows: every label layer is at opacity 0, as the airport chips are", over && o.chip === 0 && Object.values(o.labels).every((v) => v === 0), JSON.stringify(o));
  // Back out as a reader goes: the wheel, over the Diorama.
  await page.mouse.move(700, 400);
  for (let i = 0; i < 60 && (await page.evaluate(`(${GLOBE}).reveal`)) > 0; i++) {
    await page.mouse.wheel(0, 300);
    await sleep(250);
  }
  const back = await page.evaluate(opacities);
  check("labels: and they are back with the map", back.chip === 1 && Object.values(back.labels).every((v) => v === 1), JSON.stringify(back));
  await page.close();

  // (c) (g) The followed flight's label on the map, and no label in the 3D cameras.
  const t0 = Date.now() / 1000;
  page = await open(desktop, "", { lat: 33.6, lng: -84.4 }, 7, async (p) => {
    await p.route(`**/api/hex/${HEX}`, (r) => {
      const now = Date.now() / 1000;
      const aircraft = { id: HEX, callsign: CALLSIGN, typeCode: "A320", military: false, latitude: 33.7, longitude: -85.4 - (now - t0) * 0.0021, altitudeFt: 11000, onGround: false, groundSpeedKt: 420, trackDeg: 270, verticalRateFpm: 800, positionAgeS: 0 };
      return r.fulfill({ json: { hex: HEX, time: now, aircraft } });
    });
    await p.route(`**/api/flight/${CALLSIGN}`, (r) => r.fulfill({ json: { callsign: CALLSIGN, route: null } }));
  });
  await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
  await page.locator("section[aria-label^='Selected flight']").locator("visible=true").waitFor({ timeout: 15_000 });
  await page.getByRole("button", { name: "Follow this flight" }).locator("visible=true").first().click();
  const group = page.getByRole("group", { name: "En-route camera" });
  await group.waitFor({ timeout: 30_000 });
  // The journey takes the map to its own shot of the flight, close in.
  await waitForTruthy(page, `(${GLOBE}).journeyData.features.some((f) => f.properties.part === "aircraft") && (${GLOBE}).map.getZoom() > 9`, 40_000);
  const followed = of(await until(page, (s) => of(s, "journey-label").length > 0), "journey-label");
  const zoomNow = await page.evaluate(`(${GLOBE}).map.getZoom()`);
  check("labels: the followed flight's callsign, type and altitude are drawn beside it", followed.length === 1 && followed[0].text === CALLSIGN && /A320|Airbus/.test(followed[0].detail) && /11,000 ft/.test(followed[0].detail), JSON.stringify({ followed, zoomNow }));
  const hidden = `(() => { const m = (${GLOBE}).map; return ${JSON.stringify([...LAYERS, "streets"])}.filter((id) => (m.getLayoutProperty(id, "visibility") ?? "visible") !== "none"); })()`;
  for (const camera of ["Chase", "Cockpit", "Side", "Top"]) {
    await group.getByRole("button", { name: camera, exact: true }).click();
    const on = await waitForTruthy(page, `(() => { const s = ${STATE}; return s.camera === "${camera.toLowerCase()}" && !!s.terrain; })()`, 15_000).then(() => true, () => false);
    const showing = await page.evaluate(hidden);
    const drawn = await until(page, (s) => s.length === 0);
    check(`labels: in ${camera} every label is off, as chosen for the 3D cameras`, on && showing.length === 0 && drawn.length === 0, JSON.stringify({ on, showing, drawn: drawn.length }));
  }
  await group.getByRole("button", { name: "Map", exact: true }).click();
  await waitForTruthy(page, `(() => { const s = ${STATE}; return s.terrain === null && s.layer === null; })()`, 15_000).catch(() => {});
  check("labels: and on again with Map", (await page.evaluate(hidden)).length === LAYERS.length + 1);
  await page.close();

  // (f) (i) Phones at three widths and three Themes, and again with the reader's text doubled.
  for (const [width, theme] of [
    [320, "light"],
    [390, "dark"],
    [440, "satellite"],
  ]) {
    page = await open({ width, height: 844 }, `&theme=${theme}`, BUSY, 10.2);
    await waitForTruthy(page, `(${GLOBE}).drawn.length > 0`, 60_000);
    await go(page, BUSY, 11.1);
    const id = await page.evaluate(`(() => { const g = ${GLOBE}; const c = g.map.getCenter(); const d = (f) => Math.hypot(f.geometry.coordinates[0] - c.lng, f.geometry.coordinates[1] - c.lat); const f = [...g.drawn].sort((a, b) => d(a) - d(b))[0]; g.select(f.properties.id); return f.properties.id; })()`);
    const read = async () => of(await until(page, (s) => of(s, "selected-label").length === 1), "selected-label").length;
    const plain = await read();
    const sizes = await page.evaluate(`(() => { const m = (${GLOBE}).map; const z = m.getZoom(); const least = (v) => typeof v === "number" ? v : Math.min(...v.slice(3).filter((_, i) => i % 2 === 1)); return Object.fromEntries(${JSON.stringify(LAYERS)}.map((id) => [id, least(m.getLayoutProperty(id, "text-size"))])); })()`);
    await page.evaluate(`document.documentElement.style.fontSize = "200%"`);
    await sleep(800);
    const scaled = await read();
    const sideways = await page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth");
    check(`labels: at ${width} px (${theme}) the selected aircraft's label is drawn, no label under 10 px`, plain === 1 && Object.values(sizes).every((v) => v >= 10), JSON.stringify({ id, plain, sizes }));
    check(`labels: at ${width} px with text at 200% it still is, and nothing scrolls sideways`, scaled === 1 && sideways <= 0, JSON.stringify({ scaled, sideways }));
    await page.close();
  }
  check("labels: nothing went wrong in the page", problems.length === 0, problems.slice(0, 3).join(" | "));
}

// On its own: against a server already running.
if (process.argv[1] && process.argv[1].endsWith("smoke-map-labels.mjs")) {
  const results = [];
  let failures = 0;
  const check = (name, ok, detail = "") => {
    results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
    console.log(results.at(-1));
    if (!ok) failures++;
  };
  const browser = await launchChrome({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  try {
    await mapLabelChecks({ browser, base: process.env.SMOKE_URL ?? "http://localhost:3144", check });
  } catch (error) {
    check("map labels run completed", false, String(error));
  } finally {
    await browser.close();
  }
  console.log(`\n${results.length - failures}/${results.length} checks passed`);
  process.exit(failures ? 1 : 0);
}
