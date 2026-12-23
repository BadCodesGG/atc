/**
 * Measures the relief the En-route view's 3D cameras show (docs/adr/0002-en-route-custom-layer.md, #28): a flight
 * followed at FL400 on track 020 over Alabama, in Dark, each 3D camera in turn, at 1440x900; for each, the spread
 * (standard deviation) and mean of the ground's luminance, 0 to 255 (Rec. 709 weights on the screenshot's sRGB), over
 * the band the ADR's numbers are read on: x 205 to 901, y 720 to 840 px. A higher spread is plainer relief. The terrain
 * is the real Terrarium tiles (the network is needed), the feed the fixture's, the flight's reads a stub.
 *
 * Not a pass or fail: it prints the numbers, and the GL renderer they were drawn with (the ADR's are hardware GL;
 * software GL draws the same scene, but its numbers are its own). Against a server already running:
 *
 *   SMOKE_URL=http://localhost:3146 node scripts/measure-relief.mjs            hardware GL, headless
 *   SOFTWARE_GL=1 SMOKE_URL=http://localhost:3146 node scripts/measure-relief.mjs   SwiftShader, as the sw lane draws
 *   THEME=light ALT_FT=11000 ... (the theme and the flight's height; Dark at FL400 by default)
 */

import { launchChrome } from "./lib/chrome.mjs";
import { CALLSIGN, HEX, STATE } from "./lib/en-route.mjs";
import { GLOBE, selectOnMap, sleep, waitForTruthy } from "./lib/page.mjs";

const BASE = process.env.SMOKE_URL ?? "http://localhost:3146";
const THEME = process.env.THEME ?? "dark";
const ALT_FT = Number(process.env.ALT_FT ?? 40_000);
const TRACK = 20;
const SPEED_KT = 450;
/** The ground band the ADR reads, CSS px. */
const CROP = { x: 205, y: 720, width: 901 - 205, height: 840 - 720 };
const CAMERAS = ["Chase", "Cockpit", "Side", "Top"];

/** The luminance's mean and standard deviation over a PNG, decoded by the browser. */
const STATS = async (b64) => {
  const img = new Image();
  img.src = `data:image/png;base64,${b64}`;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, img.width, img.height);
  let n = 0;
  let sum = 0;
  let sq = 0;
  for (let i = 0; i < data.length; i += 4) {
    const y = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    n++;
    sum += y;
    sq += y * y;
  }
  const mean = sum / n;
  return { mean, sd: Math.sqrt(Math.max(0, sq / n - mean * mean)), pixels: n };
};

const args = process.env.SOFTWARE_GL ? ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] : ["--ignore-gpu-blocklist", "--enable-gpu"];
const browser = await launchChrome({ headless: !process.env.HEADED, args });
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const t0 = Date.now() / 1000;
  const rad = (TRACK * Math.PI) / 180;
  await page.route(`**/api/hex/${HEX}`, (r) => {
    const now = Date.now() / 1000;
    const nm = ((now - t0) * SPEED_KT) / 3600;
    const latitude = 33.7 + (nm * Math.cos(rad)) / 60;
    const longitude = -85.4 + (nm * Math.sin(rad)) / 60 / Math.cos((33.7 * Math.PI) / 180);
    const aircraft = { id: HEX, callsign: CALLSIGN, typeCode: "A320", military: false, latitude, longitude, altitudeFt: ALT_FT, onGround: false, groundSpeedKt: SPEED_KT, trackDeg: TRACK, verticalRateFpm: 0 };
    return r.fulfill({ json: { hex: HEX, time: now, aircraft } });
  });
  await page.route(`**/api/flight/${CALLSIGN}`, (r) => r.fulfill({ json: { callsign: CALLSIGN, route: null } }));
  // `fps=hold`: software GL draws 3D at a few frames a second, which would otherwise send the view back to Map.
  await page.goto(`${BASE}/?fixture=1&fps=hold&theme=${THEME}#map=7/33.6/-84.4`);
  await page.locator("main[data-on-map]").waitFor({ timeout: 60_000 });
  const renderer = await page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2");
    const info = gl?.getExtension("WEBGL_debug_renderer_info");
    return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "unknown";
  });
  console.log(`GL: ${renderer}`);
  console.log(`${THEME}, ${ALT_FT} ft, track ${TRACK}, 1440x900, crop x ${CROP.x}..${CROP.x + CROP.width} y ${CROP.y}..${CROP.y + CROP.height}`);
  await selectOnMap(page, HEX, { forgetRoute: CALLSIGN });
  await page.locator("section[aria-label^='Selected flight']").locator("visible=true").waitFor({ timeout: 15_000 });
  await page.getByRole("button", { name: "Follow this flight" }).locator("visible=true").first().click();
  const group = page.getByRole("group", { name: "En-route camera" });
  await group.waitFor({ timeout: 30_000 });
  const reader = await browser.newPage();
  for (const name of CAMERAS) {
    await group.getByRole("button", { name, exact: true }).click();
    const on = await waitForTruthy(page, `(() => { const s = ${STATE}; return !!s && s.pressed === "${name}" && !!s.terrain && s.drawn > 0; })()`, 30_000).then(() => true, () => false);
    // Settled: the rig eased in, and every tile in view loaded three reads running (or 45 s gone).
    await sleep(3_000);
    let loaded = 0;
    for (const end = Date.now() + 45_000; Date.now() < end && loaded < 3; await sleep(500)) loaded = (await page.evaluate(`${GLOBE}.map.areTilesLoaded()`)) ? loaded + 1 : 0;
    await sleep(1_000);
    const png = await page.screenshot({ clip: CROP });
    const s = await reader.evaluate(STATS, png.toString("base64"));
    if (!on || loaded < 3) failed = true;
    console.log(`${name.padEnd(8)} sd ${s.sd.toFixed(2)}  mean ${s.mean.toFixed(1)}  (${s.pixels} px${on ? "" : ", camera not on"}${loaded < 3 ? ", tiles still loading" : ""})`);
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
