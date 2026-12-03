import type { Page } from "@playwright/test";

/**
 * What scripts/smoke.mjs's own checks shared (its lines 1-135 at ee508ba), for the specs that port them: the Notification
 * recorder, the canvas check, boxes and overlaps, and the data's credit line. Plus `settle`, the smoke's
 * `waitForFunction(...).catch(() => {})` as a wait that never throws, so the named check after it reports.
 */

/** What a page loaded on an airport waits for: its movements' rows (it opens with nothing picked, so no card). */
export const LOADED = "#movements-rows li";

/** The line crediting adsb.lol and adsb.fi, along the foot of every view. */
export const DATA_CREDIT = "p:has(> a[href='https://adsb.fi'])";

/** A box on screen, as Playwright's boundingBox gives it. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The box of each selector's first match, or null where it is missing or hidden. */
export async function boxes<K extends string>(page: Page, selectors: Record<K, string>): Promise<Record<K, Box | null>> {
  const out = {} as Record<K, Box | null>;
  for (const [name, sel] of Object.entries(selectors) as [K, string][]) {
    const loc = page.locator(sel).first();
    out[name] = (await loc.count()) && (await loc.isVisible()) ? await loc.boundingBox() : null;
  }
  return out;
}

/** The pairs of the named boxes that overlap, as "a/b", leaving out the missing ones and the pairs `skip` allows. */
export function clashesOf(b: Record<string, Box | null>, skip: (p: string, q: string) => boolean = () => false): string[] {
  const names = Object.keys(b).filter((k) => b[k]);
  const clashes: string[] = [];
  for (let i = 0; i < names.length; i++)
    for (let j = i + 1; j < names.length; j++) {
      const [p, q] = [names[i], names[j]];
      if (!skip(p, q) && overlaps(b[p]!, b[q]!)) clashes.push(`${p}/${q}`);
    }
  return clashes;
}

/**
 * An init script that replaces the Notification API with a recorder (window.__notes), with `permission` (null: no
 * API at all) and, if `opted`, the page's own opt-in stored.
 */
export const recorder = (permission: string | null, opted: boolean): string => `
  window.__asked = 0;
  window.__notes = [];
  ${
    permission === null
      ? "delete window.Notification;"
      : `
  class N {
    static permission = "${permission}";
    static async requestPermission() { window.__asked++; N.permission = "granted"; return "granted"; }
    constructor(title, opts) { window.__notes.push({ title, body: opts?.body }); }
  }
  window.Notification = N;`
  }
  ${opted ? 'localStorage.setItem("atc-alerts", "on");' : ""}`;

/** The recorder's notifications so far, by title. */
export const notes = (page: Page): Promise<string[]> => page.evaluate("window.__notes.map((n) => n.title)");

/** How many times the page asked the recorder for permission. */
export const askedCount = (page: Page): Promise<number> => page.evaluate("window.__asked");

/** The screenshot of the Diorama's canvas, bytes: a flat frame compresses to almost nothing. */
export async function canvasBytes(page: Page): Promise<number> {
  // The diorama's canvas; the world map under it has its own.
  const box = await page.locator("[role='application'] canvas").boundingBox();
  // A software GPU draws slowly; give it time rather than failing on a busy machine.
  const shot = await page.screenshot({ clip: box ?? undefined, timeout: 30_000, animations: "allow", caret: "initial" });
  return shot.length;
}

/** True when the canvas shows a picture rather than one flat colour (the smoke's canvasDraws). */
export const canvasDraws = async (page: Page): Promise<boolean> => (await canvasBytes(page)) > 20_000;

/**
 * Reads `read` until `ok` holds of what it returns, or `timeout` ms pass; answers the last read and never throws
 * (a read that throws counts as `fallback`), so the named check after it says what was there.
 */
export async function settle<T>(read: () => Promise<T>, ok: (value: T) => boolean, timeout: number, fallback: T): Promise<T> {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await read().catch(() => fallback);
    if (ok(value) || Date.now() >= end) return value;
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** An element's innerText with its white space collapsed, or "" when it is not there within `timeout` ms. */
export const textOf = async (page: Page, selector: string, timeout = 5_000): Promise<string> =>
  (await page
    .locator(selector)
    .first()
    .innerText({ timeout })
    .catch(() => "")).replace(/\s+/g, " ");
