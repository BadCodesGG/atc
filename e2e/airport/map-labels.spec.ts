import type { Page } from "@playwright/test";
import { type AppPage, poll, steady } from "../support/app";
import { EN_ROUTE, GLOBE, selectOnMap, truthy } from "../support/fiber";
import { CALLSIGN, HEX, stubApi } from "../support/stubs";
import { expect, test } from "../support/test";
import { BUSY, LAYERS, NAMES, QUIET, stubMap } from "../support/map-stubs";

/**
 * The World map's labels (ported from scripts/smoke-map-labels.mjs, deleted in d686c9d): each kind is drawn from its own zoom and not
 * before it, a modelled airport's name is not doubled by an airfield's, aircraft carry their callsigns close in and
 * follow the filters, the selected and the followed flight's labels are always drawn, a tap on a callsign goes
 * through it, and none shows over the Diorama or in the En-route view's 3D cameras. On the frozen fixture's
 * traffic, with the map's tiles and glyphs made in map-stubs.ts. The smoke's "nothing went wrong in the page"
 * is the suite's clean console (support/test.ts), which also counts warnings.
 */

/** A label on screen: its layer, its text (name, label or ref), its detail line and its aircraft's id. */
interface Shown {
  layer: string;
  text: string;
  detail: string;
  id: string | null;
}

/** What the label layers have on screen now: each layer's texts or callsigns, with the layer it is in. */
const SHOWN = `(() => {
  const g = ${GLOBE};
  const layers = ${JSON.stringify(LAYERS)}.filter((id) => g.map.getLayer(id));
  return g.map.queryRenderedFeatures({ layers }).map((f) => ({ layer: f.layer.id, text: f.properties.name ?? f.properties.label ?? f.properties.ref, detail: f.properties.detail ?? "", id: f.properties.id ?? null }));
})()`;
const shown = (page: Page): Promise<Shown[]> => page.evaluate(SHOWN);

/** Moves the map there and waits until its tiles are in and its labels placed (the tiles' wait may run out). */
async function go(page: Page, { lat, lng }: { lat: number; lng: number }, zoom: number): Promise<void> {
  await page.evaluate(`(${GLOBE}).map.jumpTo({ center: [${lng}, ${lat}], zoom: ${zoom} })`);
  await truthy(page, `(${GLOBE}).map.areTilesLoaded()`, 20_000);
  // Placed once what the label layers show holds still.
  await steady(() => shown(page), "the map's labels to be placed", { every: 500 }).catch(() => {});
}

/** Reads the labels until `ok` holds of them, or ten seconds pass; answers the last read (never throws, so a check reports it). */
async function until(page: Page, ok: (seen: Shown[]) => boolean): Promise<Shown[]> {
  let seen: Shown[] = [];
  return poll(async () => (seen = await shown(page)), ok, { timeout: 10_000, every: 500, what: "the labels" }).catch(() => seen);
}

const of = (seen: Shown[], layer: string): Shown[] => seen.filter((f) => f.layer === layer);

/** Opens the fixture at `zoom` over `at` with `query` added, the map's tiles stubbed (and `setup` run first), once its style is in. */
async function openMap(app: AppPage, at: { lat: number; lng: number }, zoom: number, query = "", setup: (page: Page) => Promise<void> = async () => {}): Promise<void> {
  await stubMap(app.page);
  await setup(app.page);
  await app.open(`fixture=1${query}`, { hash: `#map=${zoom}/${at.lat}/${at.lng}` });
  await app.waitForMap();
  expect(await truthy(app.page, `!!(${GLOBE})?.map.isStyleLoaded()`, 60_000), "the map's style loads").toBe(true);
}

/** Waits for the fixture's traffic to be drawn (the smoke threw here). */
async function expectTraffic(page: Page): Promise<void> {
  expect(await truthy(page, `(${GLOBE}).drawn.length > 0`, 60_000), "the fixture's traffic is drawn").toBe(true);
}

test.describe("the map's names", () => {
  test("every name at every zoom: there from its own zoom up, and not before it", async ({ app, page }) => {
    test.setTimeout(480_000);
    await openMap(app, QUIET, 6);
    for (const zoom of [6, 7, 8, 9, 10, 11, 12, 13, 14]) {
      await go(page, QUIET, zoom + 0.05);
      const want = NAMES.filter((n) => zoom >= n.from).map((n) => `${n.drawn}: ${n.text}`);
      const got = (seen: Shown[]) => new Set(seen.map((f) => `${f.layer}: ${f.text}`));
      const seen = got(await until(page, (s) => want.every((w) => got(s).has(w))));
      const missing = want.filter((w) => !seen.has(w));
      const early = NAMES.filter((n) => zoom < n.from)
        .map((n) => `${n.drawn}: ${n.text}`)
        .filter((w) => seen.has(w));
      expect.soft({ missing, early }, `labels: at zoom ${zoom} the map names what it should (${want.length}) and nothing sooner than its zoom`).toEqual({ missing: [], early: [] });
    }
  });
});

test.describe("callsigns over traffic", () => {
  test("callsigns from zoom 9, the selected label, the filters, a click through, none over the Diorama", async ({ app, page }) => {
    test.setTimeout(480_000);
    await openMap(app, BUSY, 8.5);
    await expectTraffic(page);
    await go(page, BUSY, 8.6);
    expect.soft(of(await shown(page), "aircraft-labels"), "labels: below zoom 9 no aircraft has its callsign on the map").toEqual([]);
    await go(page, BUSY, 10.2);
    const labelled = of(await until(page, (s) => of(s, "aircraft-labels").length > 0), "aircraft-labels");
    const names: Record<string, string | null> = await page.evaluate(`Object.fromEntries((${GLOBE}).drawn.map((f) => [f.properties.id, f.properties.label ?? null]))`);
    const own = "labels: from zoom 9 aircraft have their callsigns, each its own, one label an aircraft";
    expect.soft(labelled.length, own).toBeGreaterThan(3);
    expect.soft(labelled.filter((f) => !f.text || names[f.id ?? ""] !== f.text), own).toEqual([]);
    expect.soft(new Set(labelled.map((f) => f.id)).size, own).toBe(labelled.length);
    const order: { labels: number; aircraft: number } = await page.evaluate(
      `(() => { const l = (${GLOBE}).map.getStyle().layers; return { labels: l.findIndex((x) => x.id === "aircraft-labels"), aircraft: l.findIndex((x) => x.id === "aircraft") }; })()`,
    );
    expect.soft(order.labels, "labels: the callsigns are drawn under the aircraft, so none is hidden by a name").toBeLessThan(order.aircraft);

    // The selected flight's label: always, over whatever is there, whichever aircraft it is.
    const ids = labelled.slice(0, 5).map((f) => f.id as string);
    const crowd: { id: string; at: [number, number] }[] = await page.evaluate(
      `(${GLOBE}).drawn.filter((f) => !${JSON.stringify(ids)}.includes(f.properties.id)).slice(0, 4).map((f) => ({ id: f.properties.id, at: f.geometry.coordinates }))`,
    );
    const missed: string[] = [];
    const twice: string[] = [];
    for (const { id, at } of [...ids.map((x) => ({ id: x, at: undefined })), ...crowd]) {
      const [lng, lat]: [number, number] = at ?? (await page.evaluate(`(${GLOBE}).drawn.find((f) => f.properties.id === "${id}").geometry.coordinates`));
      await page.evaluate(`(() => { const g = ${GLOBE}; g.select("${id}"); g.map.jumpTo({ center: [${lng}, ${lat}], zoom: 9.5 }); })()`);
      const s = await until(page, (x) => of(x, "selected-label").length === 1 && !of(x, "aircraft-labels").some((f) => f.id === id));
      if (of(s, "selected-label").length !== 1) missed.push(id);
      if (of(s, "aircraft-labels").some((f) => f.id === id)) twice.push(id);
    }
    const always = "labels: the selected aircraft's label is always drawn, for aircraft labelled or crowded out before";
    expect.soft({ missed, tried: ids.length + crowd.length }, always).toEqual({ missed: [], tried: ids.length + crowd.length });
    expect.soft(crowd.length, always).toBeGreaterThan(0);
    expect.soft(twice, "labels: and only once, by the selection").toEqual([]);
    await go(page, BUSY, 8.6);
    expect.soft(of(await shown(page), "selected-label"), "labels: below zoom 9 the selected flight has none either").toEqual([]);

    // Filters: an aircraft left out loses its label as it fades.
    await page.evaluate(`(${GLOBE}).select(null)`);
    await go(page, BUSY, 10.2);
    await until(page, (s) => of(s, "aircraft-labels").length > 0);
    await page.evaluate(`(() => { const g = ${GLOBE}; window.__filters = g.filters; g.setFilters({ ...g.filters, airlines: ["NOSUCH"] }); })()`);
    const left = of(await until(page, (s) => of(s, "aircraft-labels").length === 0), "aircraft-labels");
    const muted: number = await page.evaluate(`(${GLOBE}).drawn.filter((f) => f.properties.muted).length`);
    const filtered = "labels: an aircraft the filters leave out has no callsign";
    expect.soft(muted, filtered).toBeGreaterThan(0);
    expect.soft(left, filtered).toEqual([]);
    await page.evaluate(`(${GLOBE}).setFilters(window.__filters)`);

    // A tap on a callsign goes through it; one on its aircraft still picks it.
    // The fixture's traffic flies on from when the page opened, so where each aircraft is by now depends on how long
    // the steps above took. The aircraft clicked next must itself be well inside the map, not only its callsign: one
    // at the edge flies off it before selectOnMap clicks. The one nearest the middle has the most room. ROOM is
    // about the most an aircraft was seen to move here on a loaded machine before its last click (some 125 px),
    // with margin; the desktop map leaves a wide field inside it.
    await go(page, BUSY, 11.2);
    await until(page, (s) => of(s, "aircraft-labels").length > 0);
    const spot: { id: string; x: number; y: number } | null = await page.evaluate(`(() => {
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
    // Measures time: a window after the click in which nothing may be selected.
    await page.waitForTimeout(800);
    const through: string | null = await page.evaluate(`(${GLOBE}).selectedId`);
    // A missing spot fails both click checks, as the smoke's `!!spot && ...` did.
    expect.soft({ spot: !!spot, selected: through }, "labels: a click on a callsign goes through it and selects nothing").toEqual({ spot: true, selected: null });
    const picked = spot ? await selectOnMap(page, spot.id).then(() => "taken", (e: unknown) => String(e)) : "no callsign to click";
    const selected: string | null = await page.evaluate(`(${GLOBE}).selectedId`);
    expect.soft({ picked, selected }, "labels: a click on that callsign's aircraft selects it").toEqual({ picked: "taken", selected: spot?.id ?? "a callsign's aircraft" });
    await page.evaluate(`(${GLOBE}).select(null)`);

    // None over the Diorama: every layer's opacity goes with the Handover, as the chips' does.
    await page.evaluate(`(${GLOBE}).map.jumpTo({ center: [-84.4277, 33.6407], zoom: 15.5, pitch: 45 })`);
    const opacities = `(() => { const g = ${GLOBE}; const chip = g.map.getPaintProperty("airport-labels", "text-opacity"); return { reveal: g.reveal, chip, labels: Object.fromEntries(${JSON.stringify(LAYERS)}.map((id) => { const v = g.map.getPaintProperty(id, "text-opacity"); return [id, Array.isArray(v) ? v[1] : v]; })) }; })()`;
    type Opacities = { reveal: number; chip: unknown; labels: Record<string, unknown> };
    const over = await truthy(page, `(${GLOBE}).reveal === 1`, 20_000);
    const o: Opacities = await page.evaluate(opacities);
    expect.soft({ over, chip: o.chip, notZero: Object.entries(o.labels).filter(([, v]) => v !== 0) }, "labels: over the Diorama none shows: every label layer is at opacity 0, as the airport chips are").toEqual({
      over: true,
      chip: 0,
      notZero: [],
    });
    // Back out as a reader goes: the wheel, over the Diorama.
    await page.mouse.move(700, 400);
    for (let i = 0; i < 60 && (await page.evaluate<number>(`(${GLOBE}).reveal`)) > 0; i++) {
      await page.mouse.wheel(0, 300);
      // Measures time: the wheel's ticks paced as a hand turns it.
      await page.waitForTimeout(250);
    }
    const back: Opacities = await page.evaluate(opacities);
    expect.soft({ chip: back.chip, notOne: Object.entries(back.labels).filter(([, v]) => v !== 1) }, "labels: and they are back with the map").toEqual({ chip: 1, notOne: [] });
  });
});

test.describe("the followed flight's label and the 3D cameras @gpu", () => {
  test("the followed flight is labelled on the map, no label in Chase, Cockpit, Side or Top, on again with Map", async ({ app, page }) => {
    test.setTimeout(300_000);
    const t0 = Date.now() / 1000;
    await openMap(app, { lat: 33.6, lng: -84.4 }, 7, "", async (p) => {
      // The smoke's own answers: cruising west at 11,000 ft from 51 NM west of Atlanta, no route.
      await stubApi(p, `/api/hex/${HEX}`, (r) => {
        const now = Date.now() / 1000;
        const aircraft = { id: HEX, callsign: CALLSIGN, typeCode: "A320", military: false, latitude: 33.7, longitude: -85.4 - (now - t0) * 0.0021, altitudeFt: 11000, onGround: false, groundSpeedKt: 420, trackDeg: 270, verticalRateFpm: 800, positionAgeS: 0 };
        return r.fulfill({ json: { hex: HEX, time: now, aircraft } });
      });
      await stubApi(p, `/api/flight/${CALLSIGN}`, (r) => r.fulfill({ json: { callsign: CALLSIGN, route: null } }));
    });
    await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
    await expect(app.selectedCard).toBeVisible({ timeout: 15_000 });
    await app.follow();
    const group = app.enRouteCameras;
    await expect(group).toBeVisible({ timeout: 30_000 });
    // The journey takes the map to its own shot of the flight, close in.
    expect(await truthy(page, `(${GLOBE}).journeyData.features.some((f) => f.properties.part === "aircraft") && (${GLOBE}).map.getZoom() > 9`, 40_000), "the journey takes the map close in on the flight").toBe(true);
    const followed = of(await until(page, (s) => of(s, "journey-label").length > 0), "journey-label");
    const zoomNow: number = await page.evaluate(`(${GLOBE}).map.getZoom()`);
    const beside = "labels: the followed flight's callsign, type and altitude are drawn beside it";
    expect.soft({ texts: followed.map((f) => f.text), zoomNow }, beside).toEqual({ texts: [CALLSIGN], zoomNow });
    expect.soft(followed[0]?.detail ?? "", beside).toMatch(/A320|Airbus/);
    expect.soft(followed[0]?.detail ?? "", beside).toMatch(/11,000 ft/);

    const all = [...LAYERS, "streets"];
    const visible = `(() => { const m = (${GLOBE}).map; return ${JSON.stringify(all)}.filter((id) => (m.getLayoutProperty(id, "visibility") ?? "visible") !== "none"); })()`;
    for (const camera of ["Chase", "Cockpit", "Side", "Top"]) {
      await group.getByRole("button", { name: camera, exact: true }).click();
      const on = await truthy(page, `(() => { const s = ${EN_ROUTE}; return s.camera === "${camera.toLowerCase()}" && !!s.terrain; })()`, 15_000);
      const showing: string[] = await page.evaluate(visible);
      const drawn = await until(page, (s) => s.length === 0);
      expect.soft({ on, showing, drawn: drawn.length }, `labels: in ${camera} every label is off, as chosen for the 3D cameras`).toEqual({ on: true, showing: [], drawn: 0 });
    }
    await group.getByRole("button", { name: "Map", exact: true }).click();
    await truthy(page, `(() => { const s = ${EN_ROUTE}; return s.terrain === null && s.layer === null; })()`, 15_000);
    const again: string[] = await page.evaluate(visible);
    expect.soft(
      all.filter((id) => !again.includes(id)),
      "labels: and on again with Map",
    ).toEqual([]);
  });
});

test.describe("phones, three widths and three Themes, text at 200%", () => {
  for (const [width, theme] of [
    [320, "light"],
    [390, "dark"],
    [440, "satellite"],
  ] as const) {
    test(`at ${width} px (${theme})`, async ({ app, page }) => {
      test.setTimeout(240_000);
      await page.setViewportSize({ width, height: 844 });
      await openMap(app, BUSY, 10.2, `&theme=${theme}`);
      await expectTraffic(page);
      await go(page, BUSY, 11.1);
      const id: string = await page.evaluate(
        `(() => { const g = ${GLOBE}; const c = g.map.getCenter(); const d = (f) => Math.hypot(f.geometry.coordinates[0] - c.lng, f.geometry.coordinates[1] - c.lat); const f = [...g.drawn].sort((a, b) => d(a) - d(b))[0]; g.select(f.properties.id); return f.properties.id; })()`,
      );
      const read = async () => of(await until(page, (s) => of(s, "selected-label").length === 1), "selected-label").length;
      const plain = await read();
      const sizes: Record<string, number> = await page.evaluate(
        `(() => { const m = (${GLOBE}).map; const least = (v) => typeof v === "number" ? v : Math.min(...v.slice(3).filter((_, i) => i % 2 === 1)); return Object.fromEntries(${JSON.stringify(LAYERS)}.map((id) => [id, least(m.getLayoutProperty(id, "text-size"))])); })()`,
      );
      await page.evaluate(`document.documentElement.style.fontSize = "200%"`);
      await steady(() => shown(page), "the labels placed again at 200% text", { every: 500 }).catch(() => {});
      const scaled = await read();
      const sideways: number = await page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth");
      const drawnName = `labels: at ${width} px (${theme}) the selected aircraft's label is drawn, no label under 10 px`;
      expect.soft({ id, plain }, drawnName).toEqual({ id, plain: 1 });
      expect.soft(
        Object.entries(sizes).filter(([, v]) => !(v >= 10)),
        drawnName,
      ).toEqual([]);
      expect.soft({ scaled, sideways: Math.max(0, sideways) }, `labels: at ${width} px with text at 200% it still is, and nothing scrolls sideways`).toEqual({ scaled: 1, sideways: 0 });
    });
  }
});
