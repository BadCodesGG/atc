/**
 * Smoke checks for the graphics tier: the selector in every layout, theme and text size, by pointer and keyboard; a
 * choice applied live with the camera where it was and remembered; Auto's start and step down; and, by counts, the
 * frame work a still airfield no longer costs; and the page before the World map is made. scripts/smoke.mjs runs it with the rest; on its own, against a server
 * already running, all of it or one part (layout, choice, auto, counts or start):
 *
 *   SMOKE_URL=http://localhost:3131 node scripts/smoke-graphics.mjs [part]
 */

import { readFileSync } from "node:fs";
import { launchChrome } from "./lib/chrome.mjs";
import { fiber, GLOBE, sleep, waitForTruthy } from "./lib/page.mjs";
import { setSize, SIZES, sweep, THEMES } from "./smoke-phone.mjs";

const SCENE = fiber("c.composer && c.renderer", { from: "[role='application']" });
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
/** A calm report: the windsocks hang still, and nothing else on a frozen airfield moves. */
const CALM = "&sun=12:00&metar=KATL%20010052Z%2000000KT%2010SM%20CLR%2020/10%20A3000";
const MENU = "button[aria-label^='Camera and map style'], button[aria-label^='Map style'], button[aria-label^='Graphics: ']";

const menu = (page) => page.locator(MENU).locator("visible=true");
const choiceOf = (page, name) => page.getByRole("group", { name: "Graphics", exact: true }).getByRole("button", { name: name === "Auto" ? /^Auto/ : name, exact: name !== "Auto" });

async function open(browser, base, path, options, init) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  if (init) await page.addInitScript(init);
  await page.goto(`${base}${path}`);
  return { context, page };
}

const drawn = (page) => waitForTruthy(page, `!!${SCENE}`, 60_000);

/** Picks a choice from the menu, and waits for it to fold. */
async function choose(page, name) {
  await menu(page).click();
  await choiceOf(page, name).click();
  await page.getByRole("group", { name: "Graphics", exact: true }).waitFor({ state: "detached" });
}

/** What the Diorama spends, and where its camera is. */
const SPENT = `(() => {
  const s = ${SCENE};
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

/**
 * The surface behind an open menu's choices, as it was opened (before anything scrolls it): that it is the element
 * the menu's button names (`id` where it has one of its own), and is not faded. The menu's foot fades its rows, not
 * the surface behind them: what the menu covers would show through. `more` says whether the menu holds more than
 * it shows, with the fade on: nothing is proved of the fade where it does not.
 */
const menuSurface = (id) => {
  const firstPainted = (el) => {
    while (el && getComputedStyle(el).backgroundColor === "rgba(0, 0, 0, 0)") el = el.parentElement;
    return el;
  };
  const masked = (el) => {
    const style = getComputedStyle(el);
    return [style.maskImage, style.webkitMaskImage].some((m) => m && m !== "none");
  };
  const off = [];
  const group = document.querySelector("[role='group'][aria-label='Graphics']");
  const surface = firstPainted(group);
  const opener = [...document.querySelectorAll("button[aria-expanded='true'][aria-controls]")].find((b) => group && document.getElementById(b.getAttribute("aria-controls"))?.contains(group));
  const named = opener?.getAttribute("aria-controls");
  if (!surface) off.push("the menu has no surface behind its choices");
  else if (!named || surface.id !== named || (id && named !== id)) off.push(`the surface is ${surface.tagName.toLowerCase()} "${surface.id}", not the menu "${id ?? named}"`);
  if (surface && masked(surface)) off.push("the menu's own surface is faded");
  const list = group?.closest("[data-more-below]");
  return { off, more: !!list && list.scrollHeight > list.clientHeight + 2 && masked(list) };
};

/** The four choices as they stand in an open menu: each scrolled to, on the screen, 44 px or more, and not cut. */
const choicesOff = () => {
  const off = [];
  const buttons = [...document.querySelectorAll("[role='group'][aria-label='Graphics'] button")];
  if (buttons.length !== 4) off.push(`${buttons.length} choices`);
  for (const b of buttons) {
    b.scrollIntoView({ block: "nearest" });
    const r = b.getBoundingClientRect();
    const name = b.textContent.trim();
    if (r.left < -0.5 || r.right > innerWidth + 0.5 || r.top < -0.5 || r.bottom > innerHeight + 0.5) off.push(`${name} at ${Math.round(r.left)},${Math.round(r.top)}..${Math.round(r.right)},${Math.round(r.bottom)}`);
    if (r.width < 43.5 || r.height < 43.5) off.push(`${name} only ${Math.round(r.width)}x${Math.round(r.height)}`);
    if (b.scrollWidth > b.clientWidth + 1) off.push(`${name} holds ${b.scrollWidth} in ${b.clientWidth}`);
    const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    if (!hit || !b.contains(hit)) off.push(`${name} is covered`);
  }
  return off;
};

async function layoutChecks({ browser, base, check }) {
  for (const theme of THEMES) {
    const q = theme === "light" ? "" : `&theme=${theme}`;
    for (const [where, hash] of [["Diorama", ""], ["World map", "#map=5/39/-95"]]) {
      const { context, page } = await open(browser, base, `/?fixture=1${q}${hash}`, PHONE);
      await menu(page).waitFor();
      const found = [];
      let overflowed = 0;
      for (const size of SIZES) {
        await setSize(page, size);
        await menu(page).evaluate((el) => el.click());
        await sleep(80);
        const surface = await page.evaluate(menuSurface, "atc-map-style");
        if (surface.more) overflowed++;
        for (const off of [...surface.off, ...(await page.evaluate(sweep, false)), ...(await page.evaluate(choicesOff))]) found.push(`${size.width} at ${size.percent}%: ${off}`);
        await menu(page).evaluate((el) => el.click());
      }
      check(`phone ${where}, ${theme}: the graphics choices fit at ${SIZES.length} widths and text sizes, 44 px each`, found.length === 0, found.slice(0, 4).join("; "));
      check(`phone ${where}, ${theme}: the menu held more than it showed, its rows fading, at one of those sizes or more`, overflowed > 0, `${overflowed} of ${SIZES.length}`);
      await context.close();
    }
    for (const viewport of [{ width: 1280, height: 720 }, { width: 1440, height: 900 }, { width: 844, height: 390 }]) {
      for (const [where, hash] of [["Diorama", ""], ["World map", "#map=5/39/-95"]]) {
        const { context, page } = await open(browser, base, `/?fixture=1${q}${hash}`, { viewport });
        const button = page.locator("button[aria-label='Graphics: Auto']").locator("visible=true");
        await button.waitFor();
        await sleep(500);
        const found = await page.evaluate(() => {
          const b = [...document.querySelectorAll("button[aria-label='Graphics: Auto']")].find((el) => el.checkVisibility({ visibilityProperty: true }));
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
        found.push(...(await page.evaluate(menuSurface, null)).off, ...(await page.evaluate(choicesOff)));
        check(`${viewport.width}x${viewport.height} ${where}, ${theme}: the graphics button stands clear, 44 px, and its four choices fit`, found.length === 0, found.slice(0, 4).join("; "));
        await context.close();
      }
    }
  }
}

async function choiceChecks({ browser, base, check }) {
  const { context, page } = await open(browser, base, `/?fixture=1${CALM}`, PHONE);
  await drawn(page);
  await sleep(1500);
  const look = () => page.evaluate(SPENT);
  const auto = await look();
  check("a fixture on a phone: Auto is High, as it was drawn before there were tiers", auto.ratio === 2 && auto.shadow === 4096 && auto.samples === 4 && auto.ao === 16 && auto.tilt, JSON.stringify({ ...auto, camera: undefined }));
  await page.evaluate(() => (window.sameLoad = true));
  const WANT = {
    Low: { ratio: 1, shadow: 1024, samples: 0, ao: 0, bloom: null, tilt: false },
    Medium: { ratio: 1.5, shadow: 2048, samples: 2, ao: 8, bloom: null, tilt: false },
    High: { ratio: 2, shadow: 4096, samples: 4, ao: 16, bloom: null, tilt: true },
  };
  for (const [name, want] of Object.entries(WANT)) {
    await choose(page, name);
    await sleep(300);
    const { camera, ...now } = await look();
    check(`${name} is applied to the Diorama at once`, JSON.stringify(now) === JSON.stringify(want), JSON.stringify(now));
    check("... with the camera where it was, and no reload", camera === auto.camera && (await page.evaluate(() => window.sameLoad === true)));
    check("... and kept in the browser", (await page.evaluate(() => localStorage.getItem("atc-graphics"))) === name.toLowerCase());
  }
  // By keyboard: open, along to Low, press.
  await menu(page).focus();
  await page.keyboard.press("Enter");
  let steps = 0;
  while (steps++ < 20 && !(await page.evaluate(() => document.activeElement?.textContent === "Low" && !!document.activeElement.closest("[aria-label='Graphics']")))) await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  check("the keyboard picks a choice, and has the focus back on the menu's button", (await page.evaluate(() => localStorage.getItem("atc-graphics"))) === "low" && (await page.evaluate(() => /map style/i.test(document.activeElement?.getAttribute("aria-label") ?? ""))));
  await page.reload();
  await drawn(page);
  const again = await look();
  check("the choice outlives a reload", again.ratio === 1 && again.shadow === 1024, `${again.ratio}x, ${again.shadow}`);
  await menu(page).click();
  check("... and is the one shown picked", (await choiceOf(page, "Low").getAttribute("aria-pressed")) === "true" && (await choiceOf(page, "Auto").getAttribute("aria-pressed")) === "false");
  await choiceOf(page, "Auto").click();
  check("Auto forgets it", (await page.evaluate(() => localStorage.getItem("atc-graphics"))) === null && (await look()).ratio === 2);
  await context.close();

  const night = await open(browser, base, "/?fixture=1&theme=dark", PHONE);
  await drawn(night.page);
  for (const [name, bloom, shadow] of [["Low", false, 512], ["Medium", true, 1024], ["High", true, 2048]]) {
    await choose(night.page, name);
    await sleep(200);
    const now = await night.page.evaluate(SPENT);
    check(`Dark on ${name}: bloom ${bloom ? "on" : "off"}, shadow map ${shadow}`, now.bloom === bloom && now.shadow === shadow, `${now.bloom}, ${now.shadow}`);
  }
  await night.context.close();

  for (const options of [PHONE, { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }]) {
    const map = await open(browser, base, "/?fixture=1#map=5/39/-95", options);
    await waitForTruthy(map.page, `!!(${GLOBE})`, 60_000);
    await sleep(2500);
    const MAP = `(() => { const m = ${GLOBE}.map; return { ratio: m.getPixelRatio(), view: JSON.stringify([m.getCenter(), m.getZoom(), m.getBearing(), m.getPitch()]) }; })()`;
    const before = await map.page.evaluate(MAP);
    for (const [name, ratio] of [["Low", 1], ["Medium", 1.5], ["High", 2]]) {
      await choose(map.page, name);
      await waitForTruthy(map.page, `${GLOBE}.map.getPixelRatio() === ${ratio}`, 5_000).catch(() => {});
      const now = await map.page.evaluate(MAP);
      check(`World map at ${options.viewport.width}: ${name} draws it at ${ratio}x, the view where it was`, now.ratio === ratio && now.view === before.view, `${now.ratio}`);
    }
    await map.context.close();
  }

  // The feed's own frames, with the storage closed: the choice holds for the page's life.
  const shut = await open(browser, base, "/?fixture=1", PHONE, () => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new Error("blocked");
      },
    });
  });
  await drawn(shut.page);
  await choose(shut.page, "Low");
  await sleep(200);
  check("with the browser's storage blocked a choice still applies", (await shut.page.evaluate(SPENT)).ratio === 1);
  await shut.context.close();
}

/** A page on the live feed, answered by nothing: no fixture holds its tier. */
async function live(browser, base, options, init) {
  const context = await browser.newContext(options);
  await context.route((url) => url.origin !== new URL(base).origin, (route) => route.abort());
  await context.route("**/api/**", (route) => route.fulfill({ status: 503, body: "{}" }));
  const page = await context.newPage();
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "hardwareConcurrency", { get: () => 8 });
    Object.defineProperty(navigator, "deviceMemory", { get: () => 8 });
  });
  if (init) await page.addInitScript(init);
  await page.goto(base);
  await menu(page).click();
  return { context, page };
}

const heading = (page) => page.getByRole("group", { name: "Graphics", exact: true }).locator("p").textContent();

async function autoChecks({ browser, base, check }) {
  for (const [what, options, want] of [["a phone", PHONE, "Medium"], ["a strong wide screen", { viewport: { width: 1440, height: 900 } }, "High"]]) {
    const { context, page } = await live(browser, base, options);
    const said = await heading(page);
    check(`${what}: Auto starts at ${want}, and says so`, said === `Graphics (now ${want})`, said);
    check("... to a screen reader too", (await choiceOf(page, "Auto").getAttribute("aria-label")) === `Auto, now ${want}`);
    await context.close();
  }
  // Ten frames a second, whatever the machine.
  const slow = () => {
    const timers = window.setTimeout.bind(window);
    window.requestAnimationFrame = (f) => timers(() => f(performance.now()), 100);
    window.cancelAnimationFrame = (id) => window.clearTimeout(id);
  };
  const auto = await live(browser, base, PHONE, slow);
  const end = Date.now() + 60_000;
  while (Date.now() < end && !/now Low/.test((await heading(auto.page)) ?? "")) await sleep(300);
  check("frames that stay slow step Auto down, to Low", /now Low/.test(await heading(auto.page)), await heading(auto.page));
  check("... with nothing remembered", (await auto.page.evaluate(() => localStorage.getItem("atc-graphics"))) === null);
  await auto.context.close();

  const hand = await live(browser, base, PHONE, slow);
  await choiceOf(hand.page, "High").click();
  await sleep(15_000);
  await menu(hand.page).click();
  check("a choice made by hand is not stepped down by the same frames", (await choiceOf(hand.page, "High").getAttribute("aria-pressed")) === "true" && (await heading(hand.page)) === "Graphics");
  await hand.context.close();
}

/** In the page: what the next `frames` frames of the Diorama cost. A square viewport of 512 or more is the shadow map's. */
const countFrames = ([scene, frames]) => {
  return new Promise((resolve) => {
    const P = WebGL2RenderingContext.prototype;
    const kept = {};
    const n = { frames: 0, draws: 0, shadow: 0, lookups: {} };
    const mine = (gl) => gl.canvas === scene.canvas;
    let square = false;
    const wrap = (name, f) => {
      kept[name] = P[name];
      P[name] = f(kept[name]);
    };
    wrap("viewport", (o) => function (x, y, w, h) {
      if (mine(this)) square = w === h && w >= 512;
      return o.apply(this, arguments);
    });
    for (const name of ["drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced"])
      wrap(name, (o) => function (...a) {
        if (mine(this)) {
          n.draws++;
          if (square) n.shadow++;
        }
        return o.apply(this, a);
      });
    let M = scene.pathMesh.material;
    while (!Object.hasOwn(M, "customProgramCacheKey")) M = Object.getPrototypeOf(M);
    const key = M.customProgramCacheKey;
    M.customProgramCacheKey = function () {
      n.lookups[this.type] = (n.lookups[this.type] ?? 0) + 1;
      return key.call(this);
    };
    const render = scene.render;
    const started = performance.now();
    scene.render = function () {
      render.call(scene);
      if (++n.frames < frames) return;
      delete scene.render;
      Object.assign(P, kept);
      M.customProgramCacheKey = key;
      resolve({ ...n, ms: performance.now() - started });
    };
  });
};
const count = (page, frames) => page.evaluate(`(${countFrames})([${SCENE}, ${frames}])`);

async function countChecks({ browser, base, check }) {
  for (const theme of THEMES) {
    const { context, page } = await open(browser, base, `/?fixture=1${CALM}${theme === "light" ? "" : `&theme=${theme}`}`, PHONE);
    await drawn(page);
    await sleep(4000);
    const n = await count(page, 20);
    check(`${theme}: 20 frames of a still airfield render its shadow map not once`, n.shadow === 0 && n.draws > 0, `${n.shadow} shadow draws of ${n.draws}`);
    // MeshNormalMaterial is the occlusion pass's own override, shared by meshes and instances: three's, two a frame.
    const { MeshNormalMaterial: own = 0, ...ours } = n.lookups;
    check("... and look up no program of ours", Object.keys(ours).length === 0 && own <= 3 * n.frames, JSON.stringify(n.lookups));
    await page.evaluate(`${SCENE}.setRise(0.5)`);
    const moved = await count(page, 3);
    check("... until something that casts moves", moved.shadow > 0, `${moved.shadow}`);
    await context.close();
  }
  // Wind: the socks flutter, and cast.
  const { context, page } = await open(browser, base, "/?fixture=1&metar=KATL%20010052Z%2027018G28KT%2010SM%20CLR%2020/10%20A3000", PHONE);
  await drawn(page);
  await sleep(3000);
  for (const [name, ms] of [["Low", 250], ["Medium", 100]]) {
    await choose(page, name);
    await sleep(500);
    const passes = await page.evaluate(`new Promise((resolve) => {
      const s = ${SCENE};
      const started = performance.now();
      let passes = 0;
      const due = s.shadows.due;
      s.shadows.due = function (...a) { const on = due.apply(this, a); if (on) passes++; return on; };
      setTimeout(() => { delete s.shadows.due; resolve({ passes, ms: performance.now() - started }); }, 4000);
    })`);
    check(`${name}: in a wind the shadow map is rendered, at most once in ${ms} ms`, passes.passes > 0 && passes.passes <= passes.ms / ms + 1, JSON.stringify(passes));
  }
  await choose(page, "High");
  const high = await count(page, 4);
  check("High: once a frame, not again for the occlusion pass", high.shadow > 0 && high.shadow / high.frames <= 30, `${high.shadow / high.frames} shadow draws a frame`);
  await context.close();
}

const APP = readFileSync(new URL("../src/components/atc-app.tsx", import.meta.url), "utf8");
const MAP_TIMERS = ["MAP_DUE_MS", "MAP_AFTER_MS"].map((name) => {
  const ms = new RegExp(`const ${name} = ([0-9]+);`).exec(APP);
  if (!ms) throw new Error(`atc-app.tsx names no ${name}`);
  return Number(ms[1]);
});

/**
 * The page before the World map is made, held there: the two timers that make it due (atc-app.tsx, MAP_DUE_MS and
 * MAP_AFTER_MS) never fire, so what makes the map here is what the reader does, and what does not leaves none.
 */
const HOLD_MAP = `(${(held) => {
  const timers = window.setTimeout.bind(window);
  window.setTimeout = (f, ms, ...args) => (held.includes(ms) ? 0 : timers(f, ms, ...args));
}})(${JSON.stringify(MAP_TIMERS)})`;
/** The journey under way, or null with none. */
const JOURNEY = fiber(`typeof c.stage === "string" && typeof c.hex === "string" && c.origin`);
const WIDE = { viewport: { width: 1440, height: 900 } };
const FAR = { callsign: "QXE2190", registration: null, typeCode: "E170", hex: "a1b2c3", latitude: 46.2, longitude: -112.4, altitudeFt: 31000, groundSpeedKt: 440, route: null };

async function startChecks({ browser, base, check }) {
  const held = async (path, options = WIDE) => {
    const opened = await open(browser, base, path, options, HOLD_MAP);
    await opened.page.locator("section[aria-label^='Selected flight']").waitFor({ state: "attached", timeout: 60_000 });
    await drawn(opened.page);
    return opened;
  };
  const made = (page) => page.evaluate(`!!${GLOBE}`);
  const onMap = (page) => page.evaluate(() => document.querySelector("main").hasAttribute("data-on-map"));
  const shownSoon = (page) => page.locator("main[data-on-map]").waitFor({ timeout: 20_000 }).then(() => true, () => false);

  // An address's hash: what of it is kept, and whether the map is made for it.
  for (const [hash, kept, named] of [
    ["#map=NaN/NaN/NaN", "", false],
    ["#map=7/33.6/-84.4/NaN", "", false],
    ["#map=7/33.6/-84.4/30/90", "", false],
    ["#map=7/33.6", "", false],
    ["#x=1&map=7/33.6/-84.4/30/NaN&y=2", "#x=1&y=2", false],
    ["#x=1", "#x=1", false],
    ["#map=7/33.6/-84.4", null, true],
  ]) {
    const { context, page } = await held(`/?fixture=1&airline=DAL${hash}`);
    const now = new URL(page.url());
    check(`before the map is made, ${hash} ${named ? "has it made at once" : `leaves "${kept}" in the address, and makes no map`}`, named ? await shownSoon(page) : now.hash === kept && now.search === "?fixture=1&airline=DAL" && !(await made(page)) && !(await onMap(page)), page.url());
    await context.close();
  }

  // Share, with a bad hash in the address it opened on; then the hash edited.
  const { context, page } = await held("/?fixture=1#map=NaN/NaN/NaN");
  await page.getByRole("button", { name: "Share this view" }).click();
  const link = await page.locator("section[aria-label='Share this view']").getByLabel("Link to this view").inputValue();
  check("before the map is made, Share's link carries no hash", new URL(link).hash === "" && link.startsWith(`${base}/?fixture=1`) && !(await made(page)), link);
  await page.evaluate(() => window.next?.router?.refresh());
  await sleep(2000);
  check("... and a refresh of the router does not bring the bad one back", !page.url().includes("NaN"), page.url());
  await page.evaluate(() => (location.hash = "#map=NaN/1/2"));
  await sleep(1000);
  check("... nor does one typed in stay", new URL(page.url()).hash === "" && !(await made(page)), page.url());
  await page.evaluate(() => (location.hash = "#map=7/33.6/-84.4"));
  check("... while one that names a view opens the map on it", await shownSoon(page), page.url());
  await context.close();

  // What needs the map before it is made has it made, and is done then.
  const pick = await held("/?fixture=1");
  await pick.page.getByRole("button", { name: /change airport/ }).click();
  await pick.page.getByRole("combobox", { name: /Search airports/ }).fill("btp");
  await pick.page.locator(".popover-panel [role=option]").first().click();
  check("before the map is made, a pick of another airport flies the map there", await shownSoon(pick.page));
  await pick.page.locator("main:not([data-on-map]) .atc-title", { hasText: "BTP" }).waitFor({ timeout: 60_000 }).catch(() => {});
  check("... and lands", !(await onMap(pick.page)) && new URL(pick.page.url()).searchParams.get("airport") === "btp", pick.page.url());
  await pick.context.close();

  const out = await held("/?fixture=1");
  const zoom = out.page.getByRole("button", { name: "Zoom out" });
  for (let i = 0; i < 12 && !(await onMap(out.page)); i++) {
    await zoom.click();
    await sleep(700);
  }
  check("before the map is made, zooming out past the Diorama's farthest goes to it", await shownSoon(out.page));
  await out.context.close();

  const found = await open(browser, base, "/?fixture=1", WIDE, HOLD_MAP);
  await found.page.route("**/api/flight/**", (route) => route.fulfill({ json: FAR }));
  await drawn(found.page);
  await found.page.locator("#atc-search").fill(FAR.callsign);
  const offered = await found.page.locator("[role='option']", { hasText: "Follow on map" }).waitFor({ timeout: 60_000 }).then(() => true, () => false);
  if (offered) await found.page.locator("#atc-search").press("Enter");
  check("before the map is made, the search offers to follow a flight on it, and does", offered && (await shownSoon(found.page)));
  await found.context.close();

  // The journey's recording, followed out of Atlanta: nothing has the map made until the flight climbs past the Diorama.
  const left = await held("/?fixture=journey&flight=DAL1947&fixtureFrom=76");
  const flight = left.page.locator("section[aria-label^='Selected flight']");
  await flight.locator("h2", { hasText: "DAL1947" }).waitFor({ timeout: 60_000 });
  await flight.getByRole("button", { name: "Follow this flight" }).last().click();
  await waitForTruthy(left.page, `!!${JOURNEY}`, 10_000).catch(() => {});
  const followed = () => left.page.evaluate(`(() => { const j = ${JOURNEY}; return { stage: j ? j.stage : null, hex: j ? j.hex : null, map: !!${GLOBE}, onMap: document.querySelector("main").hasAttribute("data-on-map") }; })()`);
  const start = await followed();
  check("before the map is made, a flight is followed in the Diorama, with no map", start.stage === "origin" && !!start.hex && !start.map && !start.onMap, JSON.stringify(start));
  const seen = [start];
  for (const end = Date.now() + 90_000; Date.now() < end && !seen.at(-1).onMap; await sleep(150)) seen.push(await followed());
  const over = seen.at(-1);
  check("... its climb past the Diorama's farthest has the map made", over.map, JSON.stringify(over));
  check("... with the flight followed all the way", seen.every((s) => s.hex === start.hex && !!s.hex), `${seen.length} samples`);
  await left.page.locator("section[aria-label^='Followed flight']").waitFor({ timeout: 10_000 }).catch(() => {});
  check("... and hands over to the map, which follows it", over.stage === "map" && over.onMap && /DAL1947/.test(await left.page.locator("section[aria-label^='Followed flight']").innerText({ timeout: 1000 }).catch(() => "")), JSON.stringify(over));
  await left.context.close();

  // A map that cannot be made is offered for nothing.
  const none = await browser.newContext(WIDE);
  const broken = await none.newPage();
  await broken.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (...args) {
      return this.classList.contains("maplibregl-canvas") ? null : get.apply(this, args);
    };
  });
  await broken.goto(`${base}/?fixture=1`);
  await drawn(broken);
  await sleep(8000);
  await broken.getByRole("button", { name: /change airport/ }).click();
  await broken.getByRole("combobox", { name: /Search airports/ }).fill("btp");
  await broken.locator(".popover-panel [role=option]").first().click();
  check("with a map that cannot be made, a pick of another airport still switches to it", await broken.locator(".atc-title", { hasText: "BTP" }).waitFor({ timeout: 30_000 }).then(() => true, () => false));
  await none.close();
}

const PARTS = { layout: layoutChecks, choice: choiceChecks, auto: autoChecks, counts: countChecks, start: startChecks };

export async function graphicsChecks(args, parts = Object.keys(PARTS)) {
  for (const part of parts) await PARTS[part](args);
}

// On its own: against a server already running.
if (process.argv[1] && process.argv[1].endsWith("smoke-graphics.mjs")) {
  let failures = 0;
  let total = 0;
  const check = (name, ok, detail = "") => {
    total++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
    if (!ok) failures++;
  };
  const browser = await launchChrome({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  try {
    await graphicsChecks({ browser, base: process.env.SMOKE_URL ?? "http://localhost:3131", check }, process.argv[2] ? [process.argv[2]] : undefined);
  } catch (error) {
    check("graphics run completed", false, String(error));
  } finally {
    await browser.close();
  }
  console.log(`\n${total - failures}/${total} checks passed`);
  process.exit(failures ? 1 : 0);
}
