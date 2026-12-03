import { describe, expect, it } from "vitest";
import { FrameCap, GraphicsControl, type GraphicsOptions, readChoice, SETTLE_MS, ShadowCadence, SLOW_MS, startTier, TIERS, TierWatch } from "./graphics";
import { FrameWatch, SLOW_FOR_S } from "./globe/en-route-journey";

const DESKTOP = { coarse: false, shortSide: 1080, cores: 16, memoryGb: 8 };
const PHONE = { coarse: true, shortSide: 390, cores: 8, memoryGb: null };

describe("TIERS", () => {
  it("has High as the Diorama and the map were drawn before there were tiers", () => {
    expect(TIERS.high).toEqual({ pixelRatio: 2, shadowScale: 1, shadowMs: 0, aoSamples: 16, msaa: 4, bloom: true, tilt: true, fps: null });
  });

  it("spends less on every count on a lower tier", () => {
    for (const [lower, higher] of [[TIERS.low, TIERS.medium], [TIERS.medium, TIERS.high]]) {
      for (const k of ["pixelRatio", "shadowScale", "aoSamples", "msaa"] as const) expect(lower[k]).toBeLessThan(higher[k]);
      expect(lower.shadowMs).toBeGreaterThan(higher.shadowMs);
      expect(lower.fps ?? Infinity).toBeLessThan(higher.fps ?? Infinity);
    }
  });

  it("never caps the frames under the rate the En-route view gives way to Map at", () => {
    for (const t of Object.values(TIERS)) expect(t.fps ?? Infinity).toBeGreaterThan(20);
  });
});

describe("startTier", () => {
  it.each([
    ["a phone", PHONE, "medium"],
    ["a strong phone", { ...PHONE, cores: 16, memoryGb: 16 }, "medium"],
    ["a strong desktop", DESKTOP, "high"],
    ["a strong tablet that does not say its memory", { coarse: true, shortSide: 820, cores: 8, memoryGb: null }, "high"],
    ["a machine that says nothing", { coarse: false, shortSide: 900, cores: null, memoryGb: null }, "high"],
    ["few processors", { ...DESKTOP, cores: 4 }, "medium"],
    ["little memory", { ...DESKTOP, memoryGb: 4 }, "medium"],
    ["a small screen with a mouse", { ...DESKTOP, shortSide: 500 }, "high"],
  ] as const)("%s", (_, signals, tier) => expect(startTier(signals)).toBe(tier));
});

/** Feeds frames at `fps` for `ms`; the time of each step down it asked for. */
function run(watch: TierWatch, fps: number, ms: number, from = 0): number[] {
  const steps: number[] = [];
  for (let t = from; t <= from + ms; t += 1000 / fps) if (watch.frame(t)) steps.push(t);
  return steps;
}

describe("TierWatch", () => {
  it("steps down once the frames have stayed slow, after it has settled", () => {
    const [first] = run(new TierWatch(), 25, 20_000);
    expect(first).toBeGreaterThanOrEqual(SETTLE_MS + SLOW_MS - 50);
    expect(first).toBeLessThan(SETTLE_MS + SLOW_MS + 1000);
  });

  it("does not at 60 or at 45 frames a second, however long", () => {
    expect(run(new TierWatch(), 60, 60_000)).toEqual([]);
    expect(run(new TierWatch(), 45, 60_000)).toEqual([]);
  });

  it("forgives a short slow stretch, and a good one clears it", () => {
    const w = new TierWatch();
    for (let t = 0; t < 110_000; t += 5500) {
      expect(run(w, 60, 4000, t)).toEqual([]);
      expect(run(w, 20, 1450, t + 4020)).toEqual([]);
    }
  });

  it("has hysteresis: frames between slow and good neither count nor clear", () => {
    const w = new TierWatch();
    run(w, 60, 4000);
    expect(run(w, 25, 1560, 4040)).toEqual([]);
    expect(run(w, 44, 3000, 5640)).toEqual([]);
    expect(run(w, 25, 1800, 8680).length).toBe(1);
  });

  it("forgives one long stall, but not a device that draws a frame every few seconds", () => {
    const w = new TierWatch();
    run(w, 60, 5000);
    expect(w.frame(13_000)).toBe(false);
    expect(run(w, 60, 5000, 13_016)).toEqual([]);
    expect(run(new TierWatch(), 1 / 3, 30_000).length).toBeGreaterThan(0);
  });

  it("starts over on restart, with its settling time", () => {
    const w = new TierWatch();
    run(w, 20, SETTLE_MS + 2000);
    w.restart();
    expect(run(w, 20, SETTLE_MS + 2000, 60_000)).toEqual([]);
  });
});

function storage(initial: Record<string, string> = {}) {
  const kept = new Map(Object.entries(initial));
  const get = () => ({ getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  return { kept, get };
}

function control(options: Partial<GraphicsOptions> = {}) {
  const g = new GraphicsControl({ storage: storage().get, signals: DESKTOP, held: false, ...options });
  g.setBusy("model", false);
  return g;
}

/** Plays frames into the control and gives each tier it went through. */
function play(g: GraphicsControl, fps: (t: number) => number, ms: number): string[] {
  const seen: string[] = [g.state.tier];
  for (let t = 0; t < ms; t += 1000 / fps(t)) {
    g.frame(t);
    if (g.state.tier !== seen.at(-1)) seen.push(g.state.tier);
  }
  return seen;
}

describe("GraphicsControl", () => {
  it("in Auto steps down one tier at a time, to Low, and stays", () => {
    expect(play(control(), () => 20, 60_000)).toEqual(["high", "medium", "low"]);
  });

  it("stays where a step down made it fast enough", () => {
    const g = control();
    expect(play(g, () => (g.state.tier === "high" ? 25 : 60), 120_000)).toEqual(["high", "medium"]);
  });

  it("never oscillates: whatever the frames do, the tiers only fall", () => {
    expect(play(control(), (t) => (Math.floor(t / 8000) % 2 ? 60 : 15), 400_000)).toEqual(["high", "medium", "low"]);
  });

  it("a choice made by hand is never stepped down", () => {
    const g = control();
    g.choose("high");
    expect(play(g, () => 10, 60_000)).toEqual(["high"]);
    expect(g.state).toEqual({ choice: "high", tier: "high" });
  });

  it("does not judge frames drawn while the page is loading", () => {
    const g = control();
    for (const what of ["model", "map"] as const) {
      g.setBusy(what, true);
      expect(play(g, () => 10, 60_000)).toEqual(["high"]);
      g.setBusy(what, false);
    }
  });

  it("does not judge what came before the page was hidden", () => {
    const g = control();
    for (let i = 0; i < 10; i++) {
      for (let t = 0; t < SETTLE_MS + 1500; t += 50) g.frame(i * 100_000 + t);
      g.restart();
      expect(g.state.tier).toBe("high");
    }
  });

  it("held (a test's recording), Auto is High on any device and any frames; a choice by hand still holds", () => {
    const g = control({ held: true, signals: PHONE });
    expect(play(g, () => 3, 60_000)).toEqual(["high"]);
    g.choose("low");
    expect(g.state).toEqual({ choice: "low", tier: "low" });
  });

  it("remembers a choice made by hand, and forgets it on Auto", () => {
    const s = storage();
    const g = control({ storage: s.get });
    g.choose("low");
    expect(control({ storage: s.get }).state).toEqual({ choice: "low", tier: "low" });
    g.choose("auto");
    expect(s.kept.size).toBe(0);
    expect(g.state).toEqual({ choice: "auto", tier: "high" });
  });

  it("does not remember a step down, and Auto picked again is where it got to", () => {
    const s = storage();
    const g = control({ storage: s.get });
    play(g, () => 20, 8000);
    expect(g.state.tier).toBe("medium");
    expect(s.kept.size).toBe(0);
    g.choose("high");
    g.choose("auto");
    expect(g.state).toEqual({ choice: "auto", tier: "medium" });
  });

  it("works with a storage that throws, and with nonsense in it", () => {
    const broken = () => {
      throw new Error("blocked");
    };
    const g = control({ storage: broken });
    g.choose("low");
    expect(g.state.tier).toBe("low");
    expect(readChoice(storage({ "atc-graphics": "ultra" }).get)).toBe("auto");
  });

  it("tells its listeners of a change, and only then", () => {
    const g = control();
    let told = 0;
    const stop = g.subscribe(() => told++);
    g.choose("high");
    g.choose("high");
    g.choose("low");
    stop();
    g.choose("medium");
    expect(told).toBe(2);
  });
});

describe("FrameCap", () => {
  const drawn = (screen: number, fps: number | null) => {
    const cap = new FrameCap();
    let n = 0;
    for (let i = 0; i < screen * 10; i++) if (cap.due((i * 1000) / screen, fps)) n++;
    return n / 10;
  };
  it.each([
    [60, null, 60],
    [144, null, 144],
    [60, 60, 60],
    [120, 60, 60],
    [90, 60, 60],
    [60, 30, 30],
    [20, 30, 20],
  ])("a %i Hz screen held to %s draws %i", (screen, fps, want) => expect(Math.abs(drawn(screen, fps) - want)).toBeLessThan(1));
});

describe("ShadowCadence", () => {
  it("renders once, then rests until something moves", () => {
    const c = new ShadowCadence();
    expect([c.due(0, 0), c.due(16, 0), c.due(33, 0)]).toEqual([true, false, false]);
    c.move();
    expect([c.due(50, 0), c.due(66, 0)]).toEqual([true, false]);
  });

  it("renders no oftener than its cadence, and does not lose a move in between", () => {
    const c = new ShadowCadence();
    c.due(0, 100);
    c.move();
    expect([c.due(50, 100), c.due(99, 100), c.due(100, 100), c.due(250, 100)]).toEqual([false, false, true, false]);
    c.move();
    c.due(300, 100);
    c.force();
    expect(c.due(301, 100)).toBe(true);
  });
});

describe("Auto and a 3D camera's slow-frame fallback, on the same frames", () => {
  /** Plays `fps` into both, as the page does once a 3D camera rides: the fallback waits while Auto can still step down. */
  function ride(g: GraphicsControl, fps: number, ms: number) {
    const watch = new FrameWatch();
    let fellBackAt: number | null = null;
    const steps: { tier: string; at: number }[] = [];
    for (let t = 0; t < ms && fellBackAt === null; t += 1000 / fps) {
      g.frame(t);
      if (g.state.tier !== (steps.at(-1)?.tier ?? "high")) steps.push({ tier: g.state.tier, at: t });
      if (watch.frame(t, g.canStepDown)) fellBackAt = t;
    }
    return { fellBackAt, steps };
  }
  const PROMPT = SLOW_FOR_S * 1000 + 1500;

  it("under 20 fps, Auto steps down to Low before the camera gives way to Map", () => {
    const { fellBackAt, steps } = ride(control(), 15, 60_000);
    expect(steps.map((s) => s.tier)).toEqual(["medium", "low"]);
    expect(fellBackAt).not.toBeNull();
    expect(fellBackAt!).toBeGreaterThan(steps.at(-1)!.at + SLOW_FOR_S * 1000 - 100);
  });

  it("between 20 and 40 fps, Auto steps down and the camera stays", () => {
    const { fellBackAt, steps } = ride(control(), 30, 60_000);
    expect(steps.map((s) => s.tier)).toEqual(["medium", "low"]);
    expect(fellBackAt).toBeNull();
  });

  it("with nothing left for Auto to do, the camera gives way as before (a choice by hand, held, or already at Low)", () => {
    const byHand = control();
    byHand.choose("high");
    expect(ride(byHand, 15, 60_000).fellBackAt).toBeLessThan(PROMPT);
    expect(ride(control({ held: true }), 15, 60_000).fellBackAt).toBeLessThan(PROMPT);
    const atLow = control();
    play(atLow, () => 15, 60_000);
    expect(atLow.state.tier).toBe("low");
    expect(ride(atLow, 15, 60_000).fellBackAt).toBeLessThan(PROMPT);
  });
});
