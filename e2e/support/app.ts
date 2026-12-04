import type { Locator, Page } from "@playwright/test";
import { CARD } from "../../scripts/lib/sheet.mjs";
import { holdsFrames, type Lane } from "./lanes";
import { mapState, type MapState } from "./fiber";

/** The view a `#map=` address names: zoom/lat/lon[/bearing/pitch]. */
export interface MapHash {
  zoom: number;
  lat: number;
  lon: number;
  bearing: number;
  pitch: number;
}

/** Reads `#map=z/lat/lon[/bearing/pitch]` from an address; null when it names no map view. */
export function parseMapHash(href: string): MapHash | null {
  const m = /#map=([^&]*)/.exec(new URL(href).hash);
  if (!m) return null;
  const [zoom, lat, lon, bearing = 0, pitch = 0] = m[1].split("/").map(Number);
  return [zoom, lat, lon].every(Number.isFinite) ? { zoom, lat, lon, bearing, pitch } : null;
}

/** Great-circle distance between two points, metres. */
export function metresBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

/**
 * The text of the first element `locator` finds now, or null with none: a read that does not wait for one to appear
 * (as `document.querySelector(...)?.textContent`), for a poll.
 */
export async function textNow(locator: Locator): Promise<string | null> {
  const first = locator.first();
  if (!(await first.count())) return null;
  return first.textContent({ timeout: 1_000 }).catch(() => null);
}

/**
 * Polls `read` until `ok` holds of what it returns, every `every` ms, up to `timeout` ms; returns the value that
 * held, or throws with the last one read. The suite's one wait for the page's own state: page.waitForFunction
 * with a string needs eval, which the app's CSP forbids, so a read goes through page.evaluate (the debugger
 * protocol), which it does not govern.
 */
export async function poll<T>(read: () => Promise<T>, ok: (value: T) => boolean, { timeout = 30_000, every = 250, what = "the page" }: { timeout?: number; every?: number; what?: string } = {}): Promise<T> {
  const end = Date.now() + timeout;
  let last: T | undefined;
  // A read that throws (the page mid-navigation, or a bad expression) is tried again; the last error is reported.
  let failed: unknown = null;
  for (;;) {
    try {
      last = await read();
      failed = null;
    } catch (error) {
      last = undefined;
      failed = error;
    }
    if (last !== undefined && ok(last)) return last;
    if (Date.now() >= end) throw new Error(`timed out after ${timeout} ms waiting for ${what}; last read: ${failed ? `threw ${String(failed)}` : JSON.stringify(last)}`);
    await new Promise((r) => setTimeout(r, every));
  }
}

/**
 * What the reader sees of the chrome, as one string: the address's path and query and the history entry (its layers), the Sheet's
 * height and whether it moves, what is open (every control with aria-expanded true), what has focus, the card shown,
 * and whether the World map or the Diorama is on show. Not the map's view (nor the `#map=` that carries it), which a
 * followed flight keeps moving.
 */
const CHROME_NOW = `(() => {
  const sheet = document.querySelector("[data-sheet]");
  const main = document.querySelector("main");
  const active = document.activeElement;
  return JSON.stringify([
    // Not the hash: a followed flight's map rewrites its view there as it moves.
    location.pathname + location.search,
    history.length,
    history.state && history.state.atcLayers,
    sheet && sheet.dataset.height,
    sheet && sheet.dataset.moving,
    [...document.querySelectorAll("[aria-expanded='true']")].map((el) => el.getAttribute("aria-label") || el.id || el.tagName),
    active && (active.id || active.getAttribute("aria-label") || active.tagName),
    document.querySelector("${CARD} h2")?.textContent ?? null,
    main && main.hasAttribute("data-on-map"),
    document.querySelectorAll("[role='dialog'], section[aria-label='Menu'], #atc-search").length,
  ]);
})()`;

/**
 * Once the chrome is at rest after a press, a Back or a tap: the same on three reads (CHROME_NOW) 200 ms apart, after
 * at least two of the page's frames. What the press changes lands within a frame or two, and a Sheet eases to its
 * height, which a loaded software GL draws late: this waits for both, where a fixed sleep guessed. Throws, with the
 * last read, if the chrome never comes to rest within `timeout` ms.
 */
export async function settled(page: Page, timeout = 15_000): Promise<void> {
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))).catch(() => {});
  const seen: string[] = [];
  await poll(
    async () => {
      seen.push((await page.evaluate(CHROME_NOW).catch(() => "")) as string);
      return seen.slice(-3);
    },
    (last) => last.length === 3 && last[0] !== "" && last.every((v) => v === last[0]),
    { timeout, every: 200, what: "the chrome to come to rest" },
  );
}

/**
 * What `read` gives once it holds still: the same on three reads `every` ms apart (a list's scroll after a drag's
 * momentum, a count the page stops adding to). Throws, naming `what` and the last reads, after `timeout` ms.
 */
export async function steady<T>(read: () => Promise<T>, what: string, { timeout = 15_000, every = 200 }: { timeout?: number; every?: number } = {}): Promise<T> {
  const seen: string[] = [];
  let value: T | undefined;
  await poll(
    async () => {
      value = await read();
      seen.push(JSON.stringify(value));
      return seen.slice(-3);
    },
    (last) => last.length === 3 && last.every((v) => v === last[0]),
    { timeout, every, what },
  );
  return value as T;
}

/**
 * The app, as a reader drives it: DOM, role, aria and URL first. What only the page's objects know (the map's
 * camera, the journey) comes from fiber.ts.
 */
export class AppPage {
  constructor(
    readonly page: Page,
    readonly lane: Lane,
  ) {}

  /**
   * Opens the page at `query` (a search string without "?", e.g. "fixture=1") and `hash` ("#map=8/40.7/-80.1").
   * On sw and live it adds `fps=hold` (a 3D camera stays up on SwiftShader); on gpu never (lanes.ts holdsFrames).
   * `hold: false` leaves it out in any lane, for a spec of the slow-frame fallback.
   */
  async open(query = "", { hash = "", hold = true }: { hash?: string; hold?: boolean } = {}): Promise<void> {
    const params = new URLSearchParams(query);
    if (hold && holdsFrames(this.lane) && !params.has("fps")) params.set("fps", "hold");
    const search = params.toString();
    await this.page.goto(`/${search ? `?${search}` : ""}${hash}`);
  }

  /** The `main` element, which carries the theme and whether the map shows (data-on-map). */
  get main(): Locator {
    return this.page.locator("main");
  }

  /** Once the World map shows. */
  async waitForMap(timeout = 60_000): Promise<void> {
    await this.page.locator("main[data-on-map]").waitFor({ timeout });
  }

  /** Once an airport's Diorama has drawn its movements' rows (it opens with nothing picked). */
  async waitForDiorama(timeout = 60_000): Promise<void> {
    await this.page.locator("#movements-rows li").first().waitFor({ state: "attached", timeout });
  }

  /** Whether the World map shows now (rather than a Diorama). */
  async onMap(): Promise<boolean> {
    return (await this.main.getAttribute("data-on-map")) !== null;
  }

  /** The header's airport picker button ("ATL, change airport", or "Map, change airport" on the map). */
  get pickerButton(): Locator {
    return this.page.getByRole("button", { name: /, change airport$/ });
  }

  /** Picks an airport in the header's picker by its code, as a reader types it and takes the row. */
  async pickAirport(code: string): Promise<void> {
    await this.pickerButton.click();
    const search = this.page.getByRole("combobox", { name: /Search airports/ });
    await search.fill(code);
    await this.page.getByRole("option", { name: new RegExp(`^${code.toUpperCase()}\\b`) }).first().click();
  }

  /** The selected flight's card, wherever the layout shows it. */
  get selectedCard(): Locator {
    return this.page.locator("section[aria-label^='Selected flight']").filter({ visible: true });
  }

  /** The followed flight's Journey card. */
  get journeyCard(): Locator {
    return this.page.locator("section[aria-label^='Followed flight']").filter({ visible: true });
  }

  /** Presses Follow this flight on the card on show. */
  async follow(): Promise<void> {
    await this.page.getByRole("button", { name: "Follow this flight" }).filter({ visible: true }).first().click();
  }

  /** The En-route camera switch (Map, Chase, Cockpit, Side, Top) on the card on show. */
  get enRouteCameras(): Locator {
    return this.page.getByRole("group", { name: "En-route camera" }).filter({ visible: true });
  }

  /** The Diorama's camera switch (Orbit, Tower, Drone, Approach). */
  get dioramaCameras(): Locator {
    return this.page.getByRole("group", { name: "Camera", exact: true }).filter({ visible: true }).first();
  }

  /** The TimeBar's clock: its `time` element, with the zone under the time and whose time it is in its title. */
  get clock(): Locator {
    return this.page.locator("time[title]").filter({ visible: true }).first();
  }

  /** The address's `#map=` view now. */
  async mapHash(): Promise<MapHash | null> {
    return parseMapHash(this.page.url());
  }

  /** Takes the focus off any field, so a digit typed is the page's shortcut, not the reader's text. */
  async blurFocus(): Promise<void> {
    await this.page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
  }

  /** The World map's state (fiber.ts). */
  map(): Promise<MapState | null> {
    return mapState(this.page);
  }

  /** Polls the map's state until `ok` holds of it. */
  waitForMapState(ok: (s: MapState) => boolean, { timeout = 30_000, what = "the map" }: { timeout?: number; what?: string } = {}): Promise<MapState> {
    return poll(() => this.map(), (s) => !!s && ok(s), { timeout, what }) as Promise<MapState>;
  }

  /**
   * How much of `target` (a canvas, or the page) shows a picture: the share of its pixels unlike its most
   * common colour (0 for a flat fill). Read from a screenshot, so it is what the reader sees.
   */
  async detail(target: Locator | null = null): Promise<number> {
    const shot = target ? await target.screenshot({ timeout: 30_000, animations: "allow" }) : await this.page.screenshot({ timeout: 30_000, animations: "allow" });
    return this.page.evaluate(async (b64: string) => {
      const img = await new Promise<HTMLImageElement>((res, rej) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = rej;
        i.src = `data:image/png;base64,${b64}`;
      });
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const x = c.getContext("2d")!;
      x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      const counts = new Map<string, number>();
      for (let i = 0; i < d.length; i += 4) {
        const k = `${d[i] >> 3},${d[i + 1] >> 3},${d[i + 2] >> 3}`;
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
      const common = Math.max(...counts.values());
      return 1 - common / (d.length / 4);
    }, shot.toString("base64"));
  }

  /**
   * Waits until `target` (a canvas, or the page) shows a picture: its `detail` above `min`, read again every second.
   * Returns the detail that held, or the last one read once `timeout` ms pass (the caller's assertion says what failed).
   */
  async drawn(target: Locator | null = null, { min = 0.05, timeout = 30_000 }: { min?: number; timeout?: number } = {}): Promise<number> {
    let last = 0;
    await poll(
      async () => (last = await this.detail(target)),
      (d) => d > min,
      { timeout, every: 1_000, what: `a picture drawn (detail above ${min})` },
    ).catch(() => {});
    return last;
  }

  /**
   * Holds that the 3D camera `camera` stays on, with terrain, for `ms`: on gpu, with no `fps=hold`, the inverse
   * of the slow-frame fallback (a fast GPU must never be sent back to Map). Returns the samples read.
   */
  async expectStays3D(camera: string, ms: number): Promise<MapState[]> {
    const samples: MapState[] = [];
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const s = await this.map();
      if (!s || s.camera !== camera || !s.terrain) throw new Error(`${camera} did not stay 3D: ${JSON.stringify(s)} after ${samples.length} samples`);
      samples.push(s);
      await new Promise((r) => setTimeout(r, 500));
    }
    return samples;
  }
}
