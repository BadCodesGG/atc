/**
 * The graphics tier: how much the Diorama and the World map spend on a frame. A choice made by hand stands
 * as it is made, remembered in this browser; Auto starts from what the device says of itself and only ever
 * steps down, on frames that stay slow. Pure: the page's own control is components/use-graphics.ts.
 */

export type GraphicsTier = "low" | "medium" | "high";
export type GraphicsChoice = "auto" | GraphicsTier;

export const GRAPHICS_CHOICES: readonly GraphicsChoice[] = ["auto", "low", "medium", "high"];

export interface TierSettings {
  /** The most device pixels a CSS pixel is drawn with, in the Diorama and the World map. */
  pixelRatio: number;
  /** The Diorama's shadow map, as a share of the theme's own size, and the least time between two renderings of it, ms. */
  shadowScale: number;
  shadowMs: number;
  /** Ambient occlusion's samples; 0 for none. */
  aoSamples: number;
  /** Samples of the Diorama's multisampled buffer; 0 for none. */
  msaa: number;
  bloom: boolean;
  tilt: boolean;
  /** The most frames a second the Diorama draws while it leads; null for every one the screen offers. */
  fps: number | null;
}

/** High is the look the themes are made for, whole. */
export const TIERS: Record<GraphicsTier, TierSettings> = {
  low: { pixelRatio: 1, shadowScale: 0.25, shadowMs: 250, aoSamples: 0, msaa: 0, bloom: false, tilt: false, fps: 30 },
  medium: { pixelRatio: 1.5, shadowScale: 0.5, shadowMs: 100, aoSamples: 8, msaa: 2, bloom: true, tilt: false, fps: 60 },
  high: { pixelRatio: 2, shadowScale: 1, shadowMs: 0, aoSamples: 16, msaa: 4, bloom: true, tilt: true, fps: null },
};

/** What the device says of itself. */
export interface DeviceSignals {
  /** The main pointer is a finger. */
  coarse: boolean;
  /** The screen's shorter side, CSS pixels. */
  shortSide: number;
  /** Logical processors and gigabytes of memory, null where the browser does not say. */
  cores: number | null;
  memoryGb: number | null;
}

/** A touch screen whose shorter side is under this is a phone's, CSS pixels. */
const PHONE_SIDE = 600;
/** Fewer processors or less memory than these does not look strong. */
const STRONG_CORES = 6;
const STRONG_GB = 6;

/** The tier Auto starts on: High on a machine that looks strong (what it does not say counts for it), Medium on a phone or any other. */
export function startTier(s: DeviceSignals): GraphicsTier {
  if (s.coarse && s.shortSide < PHONE_SIDE) return "medium";
  return (s.cores ?? STRONG_CORES) >= STRONG_CORES && (s.memoryGb ?? STRONG_GB) >= STRONG_GB ? "high" : "medium";
}

/** After a start the frames are left alone this long, ms: the page loads, a tier change rebuilds its buffers. */
export const SETTLE_MS = 3000;
/** Frames are counted over windows of this, ms. */
const WINDOW_MS = 500;
/** Under this many frames a second a window is slow; at or over GOOD_FPS it clears what was slow before it; between, it does neither. */
const SLOW_FPS = 40;
const GOOD_FPS = 48;
/** Slow for this long in all, ms, steps down; one window never counts for more than MAX_WINDOW_MS of it, so one long stall is not a slow device. */
export const SLOW_MS = 2500;
const MAX_WINDOW_MS = 1000;

/** Watches the page's frames: answers true when they have stayed slow for long enough to step down a tier. */
export class TierWatch {
  private started: number | null = null;
  private from = 0;
  private frames = 0;
  private slow = 0;

  /** A frame at `now`, ms. */
  frame(now: number): boolean {
    this.started ??= now;
    if (now - this.started < SETTLE_MS) {
      this.from = now;
      return false;
    }
    this.frames++;
    const span = now - this.from;
    if (span < WINDOW_MS) return false;
    const fps = (this.frames * 1000) / span;
    this.from = now;
    this.frames = 0;
    if (fps < SLOW_FPS) this.slow += Math.min(span, MAX_WINDOW_MS);
    else if (fps >= GOOD_FPS) this.slow = 0;
    if (this.slow < SLOW_MS) return false;
    this.restart();
    return true;
  }

  /** Starts over, with its settling time. */
  restart(): void {
    this.started = null;
    this.frames = 0;
    this.slow = 0;
  }
}

/** Holds a loop to a frame rate: `due` says whether a frame at `now` (ms) is drawn. Late frames are not made up for. */
export class FrameCap {
  private next = -Infinity;

  due(now: number, fps: number | null): boolean {
    // A frame a millisecond early is this one: the screen's own pace is never quite even.
    if (fps !== null && now + 1 < this.next) return false;
    this.next = fps === null ? now : Math.max(this.next + 1000 / fps, now);
    return true;
  }
}

/** When the shadow map is rendered again: once something that casts has moved, no sooner than `ms` after the last time. */
export class ShadowCadence {
  private last = -Infinity;
  private moved = true;

  /** Something that casts a shadow has moved. */
  move(): void {
    this.moved = true;
  }

  /** The next frame renders it, whatever has moved and however lately it was rendered. */
  force(): void {
    this.moved = true;
    this.last = -Infinity;
  }

  /** Whether the frame at `now` (ms) renders it. */
  due(now: number, ms: number): boolean {
    if (!this.moved || now - this.last < ms) return false;
    this.moved = false;
    this.last = now;
    return true;
  }
}

const STORAGE_KEY = "atc-graphics";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The stored choice: only the three tiers are ever stored, and anything else is Auto. */
export function readChoice(storage: () => Pick<Store, "getItem">): GraphicsChoice {
  try {
    const stored = storage().getItem(STORAGE_KEY);
    return GRAPHICS_CHOICES.find((c) => c === stored) ?? "auto";
  } catch {
    return "auto";
  }
}

function storeChoice(storage: () => Store, choice: GraphicsChoice): void {
  try {
    if (choice === "auto") storage().removeItem(STORAGE_KEY);
    else storage().setItem(STORAGE_KEY, choice);
  } catch {
    // Without storage the choice lasts the page's life only.
  }
}

/** The choice, and the tier it comes to now. */
export interface GraphicsState {
  choice: GraphicsChoice;
  tier: GraphicsTier;
}

type Loading = "model" | "map";

export interface GraphicsOptions {
  /** The browser's storage, behind a function as reading it can itself throw. */
  storage: () => Store;
  signals: DeviceSignals;
  /** A recording drawn for tests, or a held frame rate: Auto is High and never steps down. */
  held: boolean;
}

/** The page's graphics control: the choice and its tier, stepped down by the frames it is told of while the choice is Auto. */
export class GraphicsControl {
  private current: GraphicsState;
  private auto: GraphicsTier;
  private readonly watch = new TierWatch();
  private readonly listeners = new Set<() => void>();
  /** What the page is still loading. */
  private readonly busy = new Set<Loading>(["model"]);

  constructor(private readonly options: GraphicsOptions) {
    this.auto = options.held ? "high" : startTier(options.signals);
    const choice = readChoice(options.storage);
    this.current = { choice, tier: this.tierOf(choice) };
  }

  /** The same object until something changes. */
  get state(): GraphicsState {
    return this.current;
  }

  get settings(): TierSettings {
    return TIERS[this.current.tier];
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The reader's choice: in force at once, and remembered. */
  choose(choice: GraphicsChoice): void {
    storeChoice(this.options.storage, choice);
    this.set(choice);
  }

  /** Whether the page is still loading the model, or the map: its frames are not judged until it has both. */
  setBusy(what: Loading, busy: boolean): void {
    if (busy) this.busy.add(what);
    else this.busy.delete(what);
    this.watch.restart();
  }

  /** What is drawn has just changed (the theme, the camera), or the page was hidden: the frames are judged from here. */
  restart(): void {
    this.watch.restart();
  }

  /**
   * Whether slow frames may still step Auto down (Auto, not held, above Low, nothing loading): while they may, a
   * 3D camera's slow-frame fallback waits (en-route-journey.ts FrameWatch), so a lower tier can keep it up.
   */
  get canStepDown(): boolean {
    const { choice, tier } = this.current;
    return choice === "auto" && !this.options.held && this.busy.size === 0 && tier !== "low";
  }

  /** A frame of the page at `now`, ms. Only Auto steps down, and never back up, so it cannot oscillate. */
  frame(now: number): void {
    const { choice, tier } = this.current;
    if (choice !== "auto" || this.options.held || this.busy.size || tier === "low") return;
    if (!this.watch.frame(now)) return;
    this.auto = tier === "high" ? "medium" : "low";
    this.set("auto");
  }

  private tierOf(choice: GraphicsChoice): GraphicsTier {
    return choice === "auto" ? this.auto : choice;
  }

  private set(choice: GraphicsChoice): void {
    const tier = this.tierOf(choice);
    if (choice === this.current.choice && tier === this.current.tier) return;
    this.current = { choice, tier };
    this.watch.restart();
    for (const l of this.listeners) l();
  }
}
