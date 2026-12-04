import { readFileSync } from "node:fs";
import path from "node:path";
import { fiberFind, truthy } from "../support/fiber";
import { expect, test } from "../support/test";
import { steady } from "../support/app";

/**
 * Ports scripts/smoke-runway-visible.mjs (deleted in d686c9d): a small airport's runway reads in its Diorama by day (#17). At BTP and BFT,
 * in Light, the runway as drawn is clearly darker than the taxiway pavement beside it and than the ground around it.
 * It measures the drawn pixels, not the theme's values: the runway's centreline is projected through the scene's own
 * camera, every overlay is hidden, and the page is sampled from a screenshot.
 */

interface P {
  x: number;
  y: number;
}
interface Runway {
  ref: string;
  width: number;
  ends: P[];
}
interface AirportFile {
  runways: Runway[];
  taxiways: { line: [number, number][] }[];
}

const load = (code: string): AirportFile => JSON.parse(readFileSync(path.join(__dirname, "../../src/data/airports", `${code}.json`), "utf8"));

/** The Diorama's scene, found from the model's own element. */
const SCENE = fiberFind(`typeof c.project === "function" && c.canvas instanceof HTMLCanvasElement`, { from: "[role='application']" });

/** WCAG contrast of two relative luminances. */
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

/** The least contrast the drawn runway holds against taxiway pavement and the ground (theme's own RUNWAY_CONTRAST is 1.3; before #17 it measured 1.14). */
const MIN_DRAWN = 1.2;
/** The runway's height in the model, metres (LAYER.runway in src/lib/scene/airport-scene.ts). */
const RUNWAY_HEIGHT = 1.2;
/** Points this close to the frame's edge, CSS pixels, are not sampled: the chrome sits there, and the blur. */
const FRAME_MARGIN = { x: 40, y: 120 };
/** How far off the runway's middle the ground is sampled, metres. */
const GROUND_OFFSET = 150;

/** Points on the runway's pavement, a quarter of its width off the centreline (clear of the dashes). */
function runwayPoints(runway: Runway) {
  const [e0, e1] = runway.ends;
  const length = Math.hypot(e1.x - e0.x, e1.y - e0.y);
  const ux = (e1.x - e0.x) / length;
  const uy = (e1.y - e0.y) / length;
  const at = (along: number, across: number): [number, number] => [e0.x + ux * along - uy * across, e0.y + uy * along + ux * across];
  const pavement = [0.3, 0.4, 0.5, 0.6, 0.7].flatMap((f) => [at(f * length, runway.width * 0.25), at(f * length, -runway.width * 0.25)]);
  return { pavement, ux, uy, length, e0 };
}

/** Midpoints of the longer mapped taxiway segments that lie well off every runway. */
function taxiwayPoints(map: AirportFile): [number, number][] {
  const off = (p: [number, number]) =>
    map.runways.every((r) => {
      const { ux, uy, e0 } = runwayPoints(r);
      return Math.abs(-(p[0] - e0.x) * uy + (p[1] - e0.y) * ux) > r.width * 2;
    });
  const points: [number, number][] = [];
  for (const t of map.taxiways) {
    for (let i = 1; i < t.line.length; i++) {
      const [a, b] = [t.line[i - 1], t.line[i]];
      const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 60 && off(mid)) points.push(mid);
    }
  }
  return points;
}

test.describe("a small airport's runway by day", () => {
  for (const code of ["btp", "bft"]) {
    test(`${code.toUpperCase()} light`, async ({ app, page }) => {
      const map = load(code);
      const runway = map.runways[0];
      await app.open(`fixture=1&airport=${code}`);
      await page.locator("[role='application'] canvas").first().waitFor({ timeout: 60_000 });
      // The scene builds, then the camera eases in to its opening framing.
      expect(await truthy(page, `!!${SCENE}`, 30_000), "the Diorama's scene is made").toBe(true);
      // Measured once the opening ease is over: where the runway's ends land holds still.
      await steady(() => page.evaluate(`(() => { const s = ${SCENE}; return [s.project(0, 0, 0), s.project(1000, 1000, 0)]; })()`), "the Diorama's opening ease to end", { timeout: 30_000, every: 500 });
      // Only the canvases: the labels, the chrome and the panels are drawn over the model.
      await page.addStyleTag({ content: "body * { visibility: hidden !important; } canvas { visibility: visible !important; }" });
      // Two frames: the style is applied and painted.
      await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

      /** Where map points land on screen, through the scene's camera; only those well inside the frame. */
      const project = (points: [number, number][]): Promise<P[]> =>
        page.evaluate(`(() => {
          const scene = ${SCENE};
          const box = scene.canvas.getBoundingClientRect();
          const m = ${JSON.stringify(FRAME_MARGIN)};
          return ${JSON.stringify(points)}
            .map(([x, y]) => scene.project(x, y, ${RUNWAY_HEIGHT}))
            .map((p) => ({ ...p, x: p.x + box.left, y: p.y + box.top }))
            .filter((p) => p.visible && p.x > m.x && p.x < innerWidth - m.x && p.y > m.y && p.y < innerHeight - m.y);
        })()`);
      /** Mean relative luminance of a 3x3 patch at each point, from a screenshot of the page (canvases alone shown). */
      const luminances = async (points: P[]): Promise<number[]> => {
        const png = (await page.screenshot()).toString("base64");
        return page.evaluate(
          async ({ png, points }) => {
            const img = new Image();
            img.src = `data:image/png;base64,${png}`;
            await img.decode();
            const c = document.createElement("canvas");
            c.width = img.width;
            c.height = img.height;
            const g = c.getContext("2d", { willReadFrequently: true })!;
            g.drawImage(img, 0, 0);
            const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
            return points.map(({ x, y }) => {
              const d = g.getImageData(Math.round(x) - 1, Math.round(y) - 1, 3, 3).data;
              let sum = 0;
              for (let i = 0; i < d.length; i += 4) sum += 0.2126 * lin(d[i] / 255) + 0.7152 * lin(d[i + 1] / 255) + 0.0722 * lin(d[i + 2] / 255);
              return sum / 9;
            });
          },
          { png, points },
        );
      };

      const { pavement, ux, uy, length, e0 } = runwayPoints(runway);
      const ground: [number, number][] = [-GROUND_OFFSET, GROUND_OFFSET].map((across) => [e0.x + ux * length * 0.5 - uy * across, e0.y + uy * length * 0.5 + ux * across]);
      const onRunway = await project(pavement);
      const onTaxiway = await project(taxiwayPoints(map));
      const onGround = await project(ground);
      const C = code.toUpperCase();
      expect.soft({ runway: onRunway.length >= 4, taxiway: onTaxiway.length >= 2 }, `${C} light: the runway ${runway.ref} is in frame (runway ${onRunway.length}, taxiway ${onTaxiway.length}, ground ${onGround.length} points)`).toEqual({ runway: true, taxiway: true });
      // Each of the two comparisons needs its points; the smoke skipped one whose points were out of frame, here it is red.
      expect.soft(onGround.length, `${C} light: the ground beside the runway is in frame`).toBeGreaterThan(0);
      const r = onRunway.length ? median(await luminances(onRunway)) : NaN;
      const t = onTaxiway.length ? median(await luminances(onTaxiway)) : NaN;
      const g = onGround.length ? median(await luminances(onGround)) : NaN;
      expect.soft(r < t, `${C} light: the runway is drawn clearly darker than the taxiway pavement (runway ${r.toFixed(3)}, taxiway ${t.toFixed(3)})`).toBe(true);
      expect.soft(contrast(r, t), `${C} light: the runway is drawn clearly darker than the taxiway pavement (contrast)`).toBeGreaterThanOrEqual(MIN_DRAWN);
      expect.soft(r < g, `${C} light: the runway is drawn clearly darker than the ground (runway ${r.toFixed(3)}, ground ${g.toFixed(3)})`).toBe(true);
      expect.soft(contrast(r, g), `${C} light: the runway is drawn clearly darker than the ground (contrast)`).toBeGreaterThanOrEqual(MIN_DRAWN);
      // "no page errors": the suite's console fixture (errors, warnings and uncaught errors) holds it, stricter.
    });
  }
});
