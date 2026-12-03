import type { Page } from "@playwright/test";
import { closeMenu, MENU, openMenu } from "../../scripts/lib/sheet.mjs";
import { type AppPage, poll, steady } from "../support/app";
import { DIORAMA, fiberFind, GLOBE, JOURNEY_EXPR, mapState, selectOnMap, truthy } from "../support/fiber";
import { CALLSIGN, HEX, stubApi, stubEnRouteFlight } from "../support/stubs";
import { expect, test } from "../support/test";
import { choicesOff, menuSurface, setSize, SIZES, sweep, THEMES } from "../support/layout-sweep";

/**
 * The graphics tier (src/lib/graphics.ts, components/use-graphics.ts), ported from scripts/smoke-graphics.mjs (deleted in d686c9d)'s
 * layout, choice, auto and counts parts (its start part is graphics-start.spec.ts): the selector in every layout,
 * theme and text size; a choice applied live with the camera where it was and remembered; Auto's start and step
 * down; and, by counts, the frame work a still airfield no longer costs. Each smoke check keeps its name, as the
 * message of an expect.soft. Every page opens at the smoke's own address, with no `fps=hold` (which, like any
 * `fixture=`, holds the tier). Plus Auto's step-down while a 3D camera rides.
 */

const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const WIDE = { viewport: { width: 1440, height: 900 } };
/** A calm report: the windsocks hang still, and nothing else on a frozen airfield moves. */
const CALM = "&sun=12:00&metar=KATL%20010052Z%2000000KT%2010SM%20CLR%2020/10%20A3000";
type Choice = "Auto" | "Low" | "Medium" | "High";

const menu = (page: Page) => page.locator(MENU).locator("visible=true");
const choiceOf = (page: Page, name: Choice) => page.getByRole("group", { name: "Graphics", exact: true }).getByRole("button", { name: name === "Auto" ? /^Auto/ : name, exact: name !== "Auto" });

/** Once the Diorama's scene is made. */
async function drawn(page: Page): Promise<void> {
  expect(await truthy(page, `!!${DIORAMA}`, 60_000), "the Diorama's scene is made").toBe(true);
}

/** Picks a choice from the menu, which closes after it. */
async function choose(page: Page, name: Choice): Promise<void> {
  await openMenu(page);
  await choiceOf(page, name).click();
  await closeMenu(page);
}

interface Spent {
  ratio: number;
  shadow: number;
  samples: number;
  ao: number | null;
  bloom: boolean | null;
  tilt: boolean;
  camera: string;
}

/** What the Diorama spends, and where its camera is. */
const SPENT = `(() => {
  const s = ${DIORAMA};
  return {
    ratio: s.canvas.width / s.canvas.clientWidth,
    shadow: s.sunLight.shadow.mapSize.x,
    samples: s.composer.renderTarget1.samples,
    ao: s.aoPass ? (s.aoPass.enabled ? s.aoPass.gtaoMaterial.defines.SAMPLES : 0) : null,
    bloom: s.bloomPass ? s.bloomPass.enabled : null,
    tilt: s.tiltPasses.some((p) => p.enabled),
    camera: JSON.stringify([s.camera.matrixWorld.elements, s.camera.projectionMatrix.elements]),
  };
})()`;
const spent = (page: Page): Promise<Spent> => page.evaluate(SPENT);
const stored = (page: Page): Promise<string | null> => page.evaluate(() => localStorage.getItem("atc-graphics"));

/** The menu's Graphics heading ("Graphics (now Medium)" under Auto, "Graphics" under a choice made by hand), the menu opened for it. */
async function heading(page: Page): Promise<string | null> {
  await openMenu(page);
  return page.getByRole("group", { name: "Graphics", exact: true }).locator("p").textContent();
}

/** Uncaught page errors only: what a describe with the console's resource failures expected still has to be clean of. */
const pageErrors = (problems: string[]) => problems.filter((p) => p.startsWith("pageerror:"));

/**
 * A page on the live feed, answered by nothing: no fixture holds its tier (the smoke's `live()`). Every off-origin
 * request is aborted and every /api/** read answered 503, on the context, so a spec's own page.route stubs win
 * over them; the device says it has 8 cores and 8 GB. `init` runs after that, before the page's own scripts.
 */
async function live(page: Page, baseURL: string, { path = "/", init }: { path?: string; init?: () => void } = {}): Promise<void> {
  const origin = new URL(baseURL).origin;
  await page.context().route((url) => url.origin !== origin, (route) => route.abort());
  await page.context().route("**/api/**", (route) => route.fulfill({ status: 503, body: "{}" }));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "hardwareConcurrency", { get: () => 8 });
    Object.defineProperty(navigator, "deviceMemory", { get: () => 8 });
  });
  if (init) await page.addInitScript(init);
  await page.goto(path);
}

/** Ten frames a second, whatever the machine: the tier's own measure (the smoke's `slow`). */
const slow = () => {
  const timers = window.setTimeout.bind(window);
  window.requestAnimationFrame = (f) => timers(() => f(performance.now()), 100);
  window.cancelAnimationFrame = (id) => window.clearTimeout(id);
};

// ---------------------------------------------------------------------------------------------------------------
// layout

test.describe("the graphics choices on a phone, at every width and text size", () => {
  test.use(PHONE);
  for (const theme of THEMES) {
    const q = theme === "light" ? "" : `&theme=${theme}`;
    for (const [where, hash] of [["Diorama", ""], ["World map", "#map=5/39/-95"]] as const) {
      test(`phone ${where}, ${theme}`, async ({ app }) => {
        test.setTimeout(420_000);
        const { page } = app;
        await page.goto(`/?fixture=1${q}${hash}`);
        await menu(page).waitFor();
        const found: string[] = [];
        let overflowed = 0;
        for (const size of SIZES) {
          await setSize(page, size);
          await openMenu(page);
          const surface = await page.evaluate(menuSurface);
          if (surface.more) overflowed++;
          for (const off of [...surface.off, ...(await page.evaluate(sweep, false)), ...(await page.evaluate(choicesOff))]) found.push(`${size.width} at ${size.percent}%: ${off}`);
          await closeMenu(page);
        }
        expect.soft(found, `phone ${where}, ${theme}: the graphics choices fit at ${SIZES.length} widths and text sizes, 44 px each`).toEqual([]);
        expect.soft(overflowed, `phone ${where}, ${theme}: the menu held more than it showed, its rows fading, at one of those sizes or more`).toBeGreaterThan(0);
      });
    }
  }
});

for (const viewport of [{ width: 1280, height: 720 }, { width: 1440, height: 900 }, { width: 844, height: 390 }]) {
  test.describe(`the menu's button and its choices at ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });
    for (const theme of THEMES) {
      const q = theme === "light" ? "" : `&theme=${theme}`;
      for (const [where, hash] of [["Diorama", ""], ["World map", "#map=5/39/-95"]] as const) {
        test(`${viewport.width}x${viewport.height} ${where}, ${theme}`, async ({ app }) => {
          const { page } = app;
          await page.goto(`/?fixture=1${q}${hash}`);
          const button = menu(page);
          await button.waitFor();
          await steady(() => button.boundingBox(), "the menu's button to hold still");
          const found = await page.evaluate(() => {
            const b = document.querySelector("[data-open-menu]")!;
            const r = b.getBoundingClientRect();
            const off = r.width < 43.5 || r.height < 43.5 ? [`button only ${r.width}x${r.height}`] : [];
            // Nothing of the chrome under it or on it (the wide column's own rows run on below its foot, cut there).
            for (const el of document.querySelectorAll("main button, main input, main a, [data-map-foot], [data-weather], [data-legend]")) {
              if (el === b || el.contains(b) || b.contains(el) || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || el.closest(".maplibregl-map, [data-column-scroll]")) continue;
              const o = el.getBoundingClientRect();
              if (o.width && o.left < r.right - 0.5 && o.right > r.left + 0.5 && o.top < r.bottom - 0.5 && o.bottom > r.top + 0.5) off.push(`${el.getAttribute("aria-label") ?? el.tagName} overlaps the button`);
            }
            return off;
          });
          await button.click();
          found.push(...(await page.evaluate(menuSurface)).off, ...(await page.evaluate(choicesOff)));
          expect.soft(found, `${viewport.width}x${viewport.height} ${where}, ${theme}: the menu's button stands clear, 44 px, and its four choices fit`).toEqual([]);
        });
      }
    }
  });
}

// ---------------------------------------------------------------------------------------------------------------
// choice

test.describe("a choice, on a phone", () => {
  test.use(PHONE);

  test("each choice applied to the Diorama at once, kept, picked by keyboard, outliving a reload, and Auto forgetting it", async ({ app }) => {
    test.setTimeout(300_000);
    const { page } = app;
    await page.goto(`/?fixture=1${CALM}`);
    await drawn(page);
    const auto = await steady(() => spent(page), "the Diorama's settings and camera to hold still", { every: 500 });
    expect.soft({ ratio: auto.ratio, shadow: auto.shadow, samples: auto.samples, ao: auto.ao, tilt: auto.tilt }, "a fixture on a phone: Auto is High, as it was drawn before there were tiers").toEqual({ ratio: 2, shadow: 4096, samples: 4, ao: 16, tilt: true });
    await page.evaluate(() => ((window as unknown as { sameLoad: boolean }).sameLoad = true));
    const WANT: Record<"Low" | "Medium" | "High", Omit<Spent, "camera">> = {
      Low: { ratio: 1, shadow: 1024, samples: 0, ao: 0, bloom: null, tilt: false },
      Medium: { ratio: 1.5, shadow: 2048, samples: 2, ao: 8, bloom: null, tilt: false },
      High: { ratio: 2, shadow: 4096, samples: 4, ao: 16, bloom: null, tilt: true },
    };
    for (const [name, want] of Object.entries(WANT) as ["Low" | "Medium" | "High", Omit<Spent, "camera">][]) {
      await choose(page, name);
      // The model is framed again for the Sheet the menu raised, and back: read once that has come to rest.
      const { camera, ...now } = await steady(() => spent(page), `${name}: the Diorama to hold still`, { every: 500 });
      expect.soft(now, `${name} is applied to the Diorama at once`).toEqual(want);
      const sameLoad = await page.evaluate(() => (window as unknown as { sameLoad?: boolean }).sameLoad === true);
      expect.soft({ camera: camera === auto.camera, sameLoad }, "... with the camera where it was, and no reload").toEqual({ camera: true, sameLoad: true });
      expect.soft(await stored(page), "... and kept in the browser").toBe(name.toLowerCase());
    }
    // By keyboard: open, along to Low, press.
    await menu(page).focus();
    await page.keyboard.press("Enter");
    const onLow = () => page.evaluate(() => document.activeElement?.textContent === "Low" && !!document.activeElement.closest("[aria-label='Graphics']"));
    let steps = 0;
    while (steps++ < 20 && !(await onLow())) await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    const focused = await page.evaluate(() => document.activeElement?.textContent === "Low");
    expect.soft({ stored: await stored(page), focused }, "the keyboard picks a choice, and keeps the focus on it").toEqual({ stored: "low", focused: true });
    await page.reload();
    await drawn(page);
    const again = await spent(page);
    expect.soft({ ratio: again.ratio, shadow: again.shadow }, "the choice outlives a reload").toEqual({ ratio: 1, shadow: 1024 });
    await menu(page).click();
    expect.soft({ low: await choiceOf(page, "Low").getAttribute("aria-pressed"), auto: await choiceOf(page, "Auto").getAttribute("aria-pressed") }, "... and is the one shown picked").toEqual({ low: "true", auto: "false" });
    await choiceOf(page, "Auto").click();
    expect.soft({ stored: await stored(page), ratio: (await spent(page)).ratio }, "Auto forgets it").toEqual({ stored: null, ratio: 2 });
  });

  test("Dark: each choice's bloom and shadow map", async ({ app }) => {
    const { page } = app;
    await page.goto("/?fixture=1&theme=dark");
    await drawn(page);
    for (const [name, bloom, shadow] of [["Low", false, 512], ["Medium", true, 1024], ["High", true, 2048]] as const) {
      await choose(page, name);
      const now = await steady(() => spent(page), `Dark on ${name}: the Diorama to hold still`);
      expect.soft({ bloom: now.bloom, shadow: now.shadow }, `Dark on ${name}: bloom ${bloom ? "on" : "off"}, shadow map ${shadow}`).toEqual({ bloom, shadow });
    }
  });

  test("with the browser's storage blocked", async ({ app }) => {
    const { page } = app;
    // The feed's own frames, with the storage closed: the choice holds for the page's life.
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new Error("blocked");
        },
      });
    });
    await page.goto("/?fixture=1");
    await drawn(page);
    await choose(page, "Low");
    expect.soft((await steady(() => spent(page), "the Diorama to hold still")).ratio, "with the browser's storage blocked a choice still applies").toBe(1);
  });
});

/** The World map at each choice: its pixel ratio, and its view untouched. */
async function mapChoices(page: Page, width: number): Promise<void> {
  await page.goto("/?fixture=1#map=5/39/-95");
  expect(await truthy(page, `!!(${GLOBE})`, 60_000), "the World map is made").toBe(true);
  const MAP = `(() => { const m = ${GLOBE}.map; return { ratio: m.getPixelRatio(), view: JSON.stringify([m.getCenter(), m.getZoom(), m.getBearing(), m.getPitch()]) }; })()`;
  const before = await steady(() => page.evaluate(MAP) as Promise<{ ratio: number; view: string }>, "the World map's view to hold still", { every: 500 });
  for (const [name, ratio] of [["Low", 1], ["Medium", 1.5], ["High", 2]] as const) {
    await choose(page, name);
    await truthy(page, `${GLOBE}.map.getPixelRatio() === ${ratio}`, 5_000);
    const now = await page.evaluate(MAP);
    expect.soft(now, `World map at ${width}: ${name} draws it at ${ratio}x, the view where it was`).toEqual({ ratio, view: before.view });
  }
}

test.describe("a choice on the World map, on a phone", () => {
  test.use(PHONE);
  test("World map at 390", async ({ app }) => {
    await mapChoices(app.page, 390);
  });
});

test.describe("a choice on the World map, on a wide 2x screen", () => {
  test.use({ ...WIDE, deviceScaleFactor: 2 });
  test("World map at 1440", async ({ app }) => {
    await mapChoices(app.page, 1440);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// auto

for (const [what, options, want] of [["a phone", PHONE, "Medium"], ["a strong wide screen", WIDE, "High"]] as const) {
  test.describe(`Auto's start on ${what}`, () => {
    test.use(options);
    // The live page's reads are aborted or answered 503, which Chrome logs as failed loads: only uncaught errors count here.
    test.use({ cleanConsole: false });
    test(`${what}: Auto starts at ${want}`, async ({ app, baseURL, consoleProblems }) => {
      const { page } = app;
      await live(page, baseURL!);
      await menu(page).click();
      const said = await heading(page);
      expect.soft(said, `${what}: Auto starts at ${want}, and says so`).toBe(`Graphics (now ${want})`);
      expect.soft(await choiceOf(page, "Auto").getAttribute("aria-label"), "... to a screen reader too").toBe(`Auto, now ${want}`);
      expect(pageErrors(consoleProblems), "no uncaught page error").toEqual([]);
    });
  });
}

test.describe("Auto's step-down @gpu", () => {
  test.use(PHONE);
  // As Auto's start: the live page's failed loads are the stubs' own, so only uncaught errors count.
  test.use({ cleanConsole: false });

  test("frames that stay slow step Auto down, to Low", async ({ app, baseURL, consoleProblems }) => {
    test.setTimeout(240_000);
    const { page } = app;
    await live(page, baseURL!, { init: slow });
    await menu(page).click();
    await poll(() => heading(page), (h) => /now Low/.test(h ?? ""), { timeout: 60_000, every: 300, what: "the heading saying now Low" }).catch(() => {});
    expect.soft(await heading(page), "frames that stay slow step Auto down, to Low").toMatch(/now Low/);
    expect.soft(await stored(page), "... with nothing remembered").toBeNull();
    expect(pageErrors(consoleProblems), "no uncaught page error").toEqual([]);
  });

  test("a choice made by hand is not stepped down by the same frames", async ({ app, baseURL, consoleProblems }) => {
    test.setTimeout(240_000);
    const { page } = app;
    await live(page, baseURL!, { init: slow });
    await menu(page).click();
    await choiceOf(page, "High").click();
    // Measures time: 15 s of slow frames, in which the choice made by hand must not be stepped down.
    await page.waitForTimeout(15_000);
    await openMenu(page);
    expect.soft({ pressed: await choiceOf(page, "High").getAttribute("aria-pressed"), heading: await heading(page) }, "a choice made by hand is not stepped down by the same frames").toEqual({ pressed: "true", heading: "Graphics" });
    expect(pageErrors(consoleProblems), "no uncaught page error").toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Auto while a 3D camera rides: the tier steps down before the camera gives way

/** FALLBACK_NOTICE.slow (en-route-journey.ts), as the Journey card shows it. */
const SLOW_NOTICE = "The 3D cameras could not keep up on this device, so you are back on Map.";
/** The choice and the tier in force (use-graphics.ts useGraphics, the state AtcApp holds). */
const QUALITY = fiberFind(`typeof c.tier === "string" && typeof c.choice === "string" && Object.keys(c).length === 2`, { state: true });
const TIERS = ["low", "medium", "high"];
const quality = (page: Page) => page.evaluate(QUALITY) as Promise<{ tier: string; choice: string } | null>;

/**
 * Frames held to `window.__slowFps` a second once the spec sets it (from a moment the spec picks; the screen's
 * own pace before): each frame waits a timer of 1000 / fps ms, so the rate is at most that, as a device that slow.
 */
const slowOnCue = () => {
  const w = window as unknown as { __slowFps?: number };
  const raf = window.requestAnimationFrame.bind(window);
  const caf = window.cancelAnimationFrame.bind(window);
  const timers = window.setTimeout.bind(window);
  // A timer's id is handed out negated, so a cancel finds which it was.
  window.requestAnimationFrame = (f) => (w.__slowFps ? -timers(() => f(performance.now()), 1000 / w.__slowFps) : raf(f));
  window.cancelAnimationFrame = (id) => (id < 0 ? window.clearTimeout(-id) : caf(id));
};

/** The cell (lib/region.ts cellAt, 4 degrees) a point falls in. */
const cellOf = (lat: number, lon: number) => ({ latitude: Math.round(lat / 4) * 4 + 0, longitude: Math.round(lon / 4) * 4 + 0 });

interface Sample {
  t: number;
  tier: string | null;
  choice: string | null;
  camera: string | null;
  pressed: string | null;
  hex: string | null;
  notice: string;
  /** The kind of notice the strip shows (it shows only the most urgent: a feed notice outranks the camera's). */
  strip: string;
  sameMap: boolean;
}

/** Rides Chase on the en-route flight on a live (unheld) page, then holds the frames to `fps` and samples until `done`. */
async function rideChaseAt(app: AppPage, baseURL: string, fps: number, done: (s: Sample) => boolean, what: string) {
  const { page } = app;
  // The en-route flight (JBU1897) from the hex stub, and the same aircraft in the map's region reads, so a page
  // with no fixture draws it; the terrain flat. Page routes, which win over live()'s context-wide 503.
  const at = await stubEnRouteFlight(page);
  await stubApi(page, "/api/region", (route) => {
    const url = new URL(route.request().url());
    const cell = { latitude: Number(url.searchParams.get("lat")), longitude: Number(url.searchParams.get("lon")) };
    const a = at();
    const here = cellOf(a.latitude, a.longitude);
    const aircraft = here.latitude === cell.latitude && here.longitude === cell.longitude ? [{ id: HEX, callsign: CALLSIGN, typeCode: "A320", military: false, latitude: a.latitude, longitude: a.longitude, altitudeFt: a.altitudeFt, onGround: false, groundSpeedKt: a.groundSpeedKt, trackDeg: a.trackDeg, verticalRateFpm: 800, positionAgeS: 0 }] : [];
    return route.fulfill({ json: { cell, time: Date.now() / 1000, aircraft } });
  });
  await live(page, baseURL, { path: "/#map=7/33.6/-84.4", init: slowOnCue });
  await app.waitForMap();
  await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
  await expect(app.selectedCard).toBeVisible({ timeout: 15_000 });
  await app.follow();
  await expect(app.enRouteCameras).toBeVisible({ timeout: 30_000 });
  expect((await quality(page))?.choice, "the page is on Auto").toBe("auto");
  // The map, marked: a tier that re-made it would lose the mark (and the camera and the journey with it).
  await page.evaluate(`(${GLOBE}).__e2eMark = true`);
  await app.enRouteCameras.getByRole("button", { name: "Chase", exact: true }).click();
  await app.waitForMapState((s) => s.camera === "chase", { timeout: 30_000, what: "Chase on" });
  const tierAtChase = (await quality(page))?.tier ?? "none";
  await page.evaluate((fps) => ((window as unknown as { __slowFps: number }).__slowFps = fps), fps);
  const t0 = Date.now();

  const notice = page.locator("[data-en-route-notice]");
  const samples: Sample[] = [];
  const read = async (): Promise<Sample> => {
    const q = await quality(page);
    const s = await mapState(page);
    const j = (await page.evaluate(JOURNEY_EXPR)) as { hex: string } | null;
    const sample = {
      t: Date.now() - t0,
      tier: q?.tier ?? null,
      choice: q?.choice ?? null,
      camera: s?.camera ?? null,
      pressed: s?.pressed ?? null,
      hex: j?.hex ?? null,
      notice: (await notice.count()) ? await notice.first().innerText() : "",
      strip: (await page.locator("[data-notice]").count()) ? ((await page.locator("[data-notice]").first().getAttribute("data-notice")) ?? "") : "",
      sameMap: (await page.evaluate(`!!(${GLOBE}) && (${GLOBE}).__e2eMark === true`)) as boolean,
    };
    samples.push(sample);
    return sample;
  };
  await poll(read, done, { timeout: 120_000, every: 250, what });
  // A few seconds more: nothing undoes it.
  // Measures time: a 3 s window after the step in which nothing may undo it.
  await page.waitForTimeout(3_000);
  const last = await read();
  return { tierAtChase, samples, last };
}

test.describe("Auto while a 3D camera rides @gpu", () => {
  test.use(WIDE);
  // A live page, as Auto's start: the failed loads are the stubs' own, so only uncaught errors count.
  test.use({ cleanConsole: false });

  test("frames that stay under 20 fps under Chase: Auto steps down to Low, then Chase gives way to Map, the flight followed throughout", async ({ app, baseURL, consoleProblems, lane }, testInfo) => {
    test.setTimeout(360_000);
    const { page } = app;
    const { tierAtChase, samples, last } = await rideChaseAt(app, baseURL!, 15, (s) => s.camera === "map" && s.tier === "low", "Chase back on Map and Auto at Low");
    await testInfo.attach("samples", { body: JSON.stringify({ tierAtChase, samples }, null, 1), contentType: "application/json" });

    const fellBack = samples.find((s) => s.camera === "map");
    const stepped = samples.find((s) => s.tier !== tierAtChase);
    // The strip shows the most urgent notice only: the stubbed page's feed notice can hold it over the camera's.
    const said = samples.some((s) => s.notice.includes(SLOW_NOTICE)) || (!!fellBack && fellBack.strip !== "" && fellBack.strip !== "camera");
    expect.soft({ fellBack: !!fellBack, said, strip: fellBack?.strip }, "Chase gives way to Map, the strip saying why (or holding a more urgent notice)").toMatchObject({ fellBack: true, said: true });
    expect.soft({ camera: last.camera, pressed: last.pressed, tier: last.tier, choice: last.choice }, "... and stays on Map, Auto stepped down to Low").toEqual({ camera: "map", pressed: "Map", tier: "low", choice: "auto" });
    expect.soft(samples.filter((s) => s.hex !== HEX).map((s) => `${s.t} ms: ${s.hex}`), "the same flight followed throughout").toEqual([]);
    expect.soft(samples.filter((s) => !s.sameMap).map((s) => `${s.t} ms`), "the tier's steps keep the same map (not re-made)").toEqual([]);
    await expect.soft(app.journeyCard, "the Journey card still shows").toBeVisible();
    expect.soft(await stored(page), "Auto's steps are not remembered").toBeNull();
    if (tierAtChase === "low") {
      // On software GL the map alone is slow enough for Auto to reach Low before Chase is pressed: nothing to order.
      testInfo.annotations.push({ type: "note", description: "Auto was already at Low when Chase started: the order of the fallback and the step-down was not observed in this lane." });
    } else if (lane !== "gpu") {
      // SwiftShader draws Chase under 15 fps by itself and stalls the page for tens of seconds as a tier rebuilds
      // (a 38 s gap between two reads was seen), so neither the order of Low and the fallback nor their timing can
      // be read here: the gpu lane, whose frames the throttle sets, asserts both.
      testInfo.annotations.push({ type: "note", description: `Auto started Chase at ${tierAtChase}; the order and the ~14 s bound are the gpu lane's to assert.` });
    } else {
      // Auto gets its chance first (graphics.ts canStepDown; en-route-journey.ts FrameWatch counts its 3 s under
      // 20 fps only once Auto is at Low): Auto steps down to Low while Chase rides, then Chase gives way.
      const atLow = samples.find((s) => s.tier === "low");
      expect.soft(TIERS.indexOf(tierAtChase), "Auto had not stepped below its start before Chase").toBeGreaterThan(0);
      expect.soft({ steppedAt: stepped?.t, cameraAtStep: stepped?.camera }, "Auto's first step comes while Chase still rides").toMatchObject({ cameraAtStep: "chase" });
      expect.soft({ lowAt: atLow?.t, fellBackAt: fellBack?.t, lowFirst: !!fellBack && !!atLow && atLow.t < fellBack.t }, "Auto reaches Low before the 3D camera gives way").toMatchObject({ lowFirst: true });
      // The owner's bound (2026-12-03, CONTEXT.md): from High, two steps of Auto's 3 s settling and 2.5 s of slow
      // frames, then FrameWatch's 3 s, about 14 s; the half-second windows and the sampling add a little.
      expect.soft(fellBack?.t ?? Infinity, `the slow camera gives way within about 14 s of the slow frames (${fellBack?.t} ms)`).toBeLessThan(17_000);
    }
    expect(pageErrors(consoleProblems), "no uncaught page error").toEqual([]);
  });
});

test.describe("Auto while a 3D camera rides at 30 fps @gpu-only", () => {
  test.use(WIDE);
  test.use({ cleanConsole: false });

  // 30 fps is under Auto's 40 but over the fallback's 20: Auto steps down, and Chase is never dropped. Only a GPU
  // draws Chase faster than 30 fps to begin with, so SwiftShader cannot show it.
  test("frames held to 30 fps under Chase: Auto steps down to Low and Chase stays", async ({ app, baseURL, consoleProblems }, testInfo) => {
    test.setTimeout(360_000);
    const { tierAtChase, samples, last } = await rideChaseAt(app, baseURL!, 30, (s) => s.tier === "low" || s.camera !== "chase", "Auto at Low (or Chase dropped)");
    await testInfo.attach("samples", { body: JSON.stringify({ tierAtChase, samples }, null, 1), contentType: "application/json" });
    expect.soft(TIERS.indexOf(tierAtChase), "Auto had not stepped below its start before Chase").toBeGreaterThan(0);
    expect.soft(samples.filter((s) => s.camera !== "chase").map((s) => `${s.t} ms: ${s.camera}`), "Chase is never dropped at 30 fps").toEqual([]);
    expect.soft({ camera: last.camera, tier: last.tier, notice: last.notice }, "... Auto at Low, Chase still on, no notice").toEqual({ camera: "chase", tier: "low", notice: "" });
    expect(pageErrors(consoleProblems), "no uncaught page error").toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// counts

interface CountedScene {
  canvas: HTMLCanvasElement;
  pathMesh: { material: object };
  render: () => void;
}
interface Counted {
  frames: number;
  draws: number;
  shadow: number;
  lookups: Record<string, number>;
  ms: number;
}

/** In the page: what the next `frames` frames of the Diorama cost. A square viewport of 512 or more is the shadow map's. */
const countFrames = ([scene, frames]: [CountedScene, number]) => {
  return new Promise((resolve) => {
    const P = WebGL2RenderingContext.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
    const kept: Record<string, (...a: unknown[]) => unknown> = {};
    const n = { frames: 0, draws: 0, shadow: 0, lookups: {} as Record<string, number> };
    const mine = (gl: WebGL2RenderingContext) => gl.canvas === scene.canvas;
    let square = false;
    const wrap = (name: string, f: (o: (...a: unknown[]) => unknown) => (...a: unknown[]) => unknown) => {
      kept[name] = P[name];
      P[name] = f(kept[name]);
    };
    wrap("viewport", (o) =>
      function (this: WebGL2RenderingContext, ...a: unknown[]) {
        if (mine(this)) square = a[2] === a[3] && (a[2] as number) >= 512;
        return o.apply(this, a);
      },
    );
    for (const name of ["drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced"])
      wrap(name, (o) =>
        function (this: WebGL2RenderingContext, ...a: unknown[]) {
          if (mine(this)) {
            n.draws++;
            if (square) n.shadow++;
          }
          return o.apply(this, a);
        },
      );
    let M = scene.pathMesh.material as Record<string, unknown>;
    while (!Object.hasOwn(M, "customProgramCacheKey")) M = Object.getPrototypeOf(M);
    const key = M.customProgramCacheKey as (this: unknown) => string;
    M.customProgramCacheKey = function (this: { type: string }) {
      n.lookups[this.type] = (n.lookups[this.type] ?? 0) + 1;
      return key.call(this);
    };
    const render = scene.render;
    const started = performance.now();
    scene.render = function () {
      render.call(scene);
      if (++n.frames < frames) return;
      delete (scene as { render?: unknown }).render;
      Object.assign(P, kept);
      M.customProgramCacheKey = key;
      resolve({ ...n, ms: performance.now() - started });
    };
  });
};
const count = (page: Page, frames: number): Promise<Counted> => page.evaluate(`(${countFrames})([${DIORAMA}, ${frames}])`);

test.describe("what a still airfield costs a frame, on a phone", () => {
  test.use(PHONE);

  for (const theme of THEMES) {
    test(`${theme}: a still airfield, then one that moves`, async ({ app }) => {
      const { page } = app;
      await page.goto(`/?fixture=1${CALM}${theme === "light" ? "" : `&theme=${theme}`}`);
      await drawn(page);
      // Counted once the opening ease is over and the camera holds still.
      await steady(() => spent(page).then((s) => s.camera), `${theme}: the Diorama's camera to hold still`, { timeout: 30_000, every: 500 });
      const n = await count(page, 20);
      expect.soft(n.shadow, `${theme}: 20 frames of a still airfield render its shadow map not once`).toBe(0);
      expect.soft(n.draws, `${theme}: 20 frames of a still airfield render its shadow map not once`).toBeGreaterThan(0);
      // MeshNormalMaterial is the occlusion pass's own override, shared by meshes and instances: three's, two a frame.
      const { MeshNormalMaterial: own = 0, ...ours } = n.lookups;
      expect.soft(ours, "... and look up no program of ours").toEqual({});
      expect.soft(own, "... and look up no program of ours").toBeLessThanOrEqual(3 * n.frames);
      // In one task with the count: the frame after it casts the shadow, and one drawn before the count began would take it.
      const moved: Counted = await page.evaluate(`(([scene, frames]) => { scene.setRise(0.5); return (${countFrames})([scene, frames]); })([${DIORAMA}, 3])`);
      expect.soft(moved.shadow, "... until something that casts moves").toBeGreaterThan(0);
    });
  }

  test("in a wind: the shadow map's cadence on each choice", async ({ app }) => {
    const { page } = app;
    // Wind: the socks flutter, and cast.
    await page.goto("/?fixture=1&metar=KATL%20010052Z%2027018G28KT%2010SM%20CLR%2020/10%20A3000");
    await drawn(page);
    await steady(() => spent(page).then((s) => s.camera), "the Diorama's camera to hold still", { timeout: 30_000, every: 500 });
    for (const [name, ms] of [["Low", 250], ["Medium", 100]] as const) {
      await choose(page, name);
      await steady(() => spent(page), `${name}: the Diorama to hold still`);
      const passes: { passes: number; ms: number } = await page.evaluate(`new Promise((resolve) => {
        const s = ${DIORAMA};
        const started = performance.now();
        let passes = 0;
        const due = s.shadows.due;
        s.shadows.due = function (...a) { const on = due.apply(this, a); if (on) passes++; return on; };
        setTimeout(() => { delete s.shadows.due; resolve({ passes, ms: performance.now() - started }); }, 4000);
      })`);
      expect.soft(passes.passes, `${name}: in a wind the shadow map is rendered, at most once in ${ms} ms`).toBeGreaterThan(0);
      expect.soft(passes.passes, `${name}: in a wind the shadow map is rendered, at most once in ${ms} ms`).toBeLessThanOrEqual(passes.ms / ms + 1);
    }
    await choose(page, "High");
    const high = await count(page, 4);
    expect.soft(high.shadow, "High: once a frame, not again for the occlusion pass").toBeGreaterThan(0);
    expect.soft(high.shadow / high.frames, "High: once a frame, not again for the occlusion pass").toBeLessThanOrEqual(30);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// frame rate per tier, on this PC's GPU

/** The most frames a second each tier draws (graphics.ts TIERS fps). */
const CAP = { Low: 30, Medium: 60 } as const;
/** A tier's rate may sit this far under its cap and no further, on a real GPU drawing a still airfield. */
const FLOOR = 0.75;
/** And this far over it: a frame timer's own jitter. */
const OVER = 1.1;

/** How many frames the Diorama draws a second, counted over `ms` from its own render calls. */
const framesPerSecond = (page: Page, ms: number): Promise<number> =>
  page.evaluate(`new Promise((resolve) => {
    const s = ${DIORAMA};
    const render = s.render;
    let frames = 0;
    s.render = function (...a) { frames++; return render.apply(this, a); };
    const started = performance.now();
    setTimeout(() => { delete s.render; resolve((frames * 1000) / (performance.now() - started)); }, ${ms});
  })`);

test.describe("the frame rate each tier draws at @gpu-only", () => {
  test.use(WIDE);

  test("Low draws near 30 a second and Medium near 60, each over its floor", async ({ app }, testInfo) => {
    test.setTimeout(180_000);
    const { page } = app;
    await page.goto(`/?fixture=1${CALM}`);
    await drawn(page);
    await steady(() => spent(page).then((s) => s.camera), "the Diorama's camera to hold still", { timeout: 30_000, every: 500 });
    const seen: Record<string, number> = {};
    for (const name of ["Low", "Medium"] as const) {
      await choose(page, name);
      await steady(() => spent(page), `${name}: the Diorama to hold still`);
      // Measures time: frames counted over 4 s.
      const fps = await framesPerSecond(page, 4_000);
      seen[name] = Math.round(fps * 10) / 10;
      expect.soft(fps, `${name}: at most ${CAP[name]} frames a second (${fps.toFixed(1)})`).toBeLessThanOrEqual(CAP[name] * OVER);
      expect.soft(fps, `${name}: at least ${CAP[name] * FLOOR} frames a second on this GPU (${fps.toFixed(1)})`).toBeGreaterThanOrEqual(CAP[name] * FLOOR);
    }
    testInfo.annotations.push({ type: "frames a second", description: JSON.stringify(seen) });
  });
});
