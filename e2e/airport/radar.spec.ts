import { truthy } from "../support/fiber";
import { expect, test } from "../support/test";
import { closeMenu, openMenu } from "../../scripts/lib/sheet.mjs";
import { textOf } from "./smoke-helpers";
import { poll } from "../support/app";

/**
 * The weather radar layer (RainViewer), ported from scripts/smoke.mjs (as it was at ee508ba) lines 891-961: off until asked for, nothing
 * fetched before then, credited while on; a service that is down said once, in the notice strip, the switch left
 * on; a press while down turns it off for real; on again, the app's own retry brings it back with no hammering.
 * One test: the flow shares the page, its request counts and the stub's mode.
 */

// The smoke's library default: an action on a control that never comes fails in 30 s, not at the test's timeout.
test.use({ actionTimeout: 30_000 });

const INDEX = "https://api.rainviewer.com/public/weather-maps.json";
const TILE = "https://tilecache.rainviewer.com/";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const UNAVAILABLE = "Radar unavailable right now";
const STRIP = "[data-top-chrome] [role='status']";

test.describe("the weather radar layer", () => {
  // The index is answered 503 on purpose, and Chrome logs "Failed to load resource: ... 503" as a console error for
  // it: not the page's fault. The console rule is off here; the smoke's own check, no uncaught page error, is held below.
  test.use({ cleanConsole: false });

  test("off until asked, credited while on, down said once, off for real, back on its own", async ({ app, page, consoleProblems }) => {
    // Its waits add up past the default three minutes: the service's return alone may take 45 s.
    test.setTimeout(300_000);
    const pageErrors = () => consoleProblems.filter((p) => p.startsWith("pageerror:"));
    const requests = { index: 0, tiles: 0 };
    let mode: "ok" | "down" = "ok";
    page.on("request", (r) => {
      if (r.url().startsWith(INDEX)) requests.index++;
      if (r.url().startsWith(TILE)) requests.tiles++;
    });
    await page.route(`${INDEX}*`, (route) => {
      if (mode === "down") return route.fulfill({ status: 503, body: "down", headers: { "access-control-allow-origin": "*" } });
      const now = Math.floor(Date.now() / 1000);
      return route.fulfill({ json: { version: "2.0", generated: now, host: "https://tilecache.rainviewer.com", radar: { past: [{ time: now - 600, path: "/v2/radar/aaaa1111" }, { time: now - 60, path: "/v2/radar/bbbb2222" }], nowcast: [] } }, headers: { "access-control-allow-origin": "*" } });
    });
    await page.route(`${TILE}**`, (route) => route.fulfill({ body: PNG, contentType: "image/png", headers: { "access-control-allow-origin": "*" } }));
    await app.open("fixture=1", { hash: "#map=5.5/38.5/-96" });
    await page.locator("main[data-on-map]").waitFor({ timeout: 30_000 });
    // Measures time: a window after the map shows in which nothing may be fetched for the radar while it is off.
    await page.waitForTimeout(2_500);

    // The radar's switch is in the menu's Layers group, on the map; its credit on the map above the Sheet.
    const toggle = page.locator("[data-radar] button");
    const pressed = () => toggle.getAttribute("aria-pressed", { timeout: 5_000 }).catch(() => null);
    await openMenu(page);
    {
      const name = "the radar toggle is on the map, off, and nothing has been fetched for it";
      expect.soft(await pressed(), name).toBe("false");
      expect.soft({ ...requests }, name).toEqual({ index: 0, tiles: 0 });
    }
    await toggle.click();
    await closeMenu(page);
    const credit = page.locator("[data-radar-credit] a[href='https://www.rainviewer.com/']");
    await credit.waitFor({ state: "attached", timeout: 15_000 }).catch(() => {});
    await openMenu(page);
    {
      const name = "on, the radar shows RainViewer's credit with a link";
      expect.soft(await pressed(), name).toBe("true");
      expect.soft(await credit.innerText({ timeout: 5_000 }).catch(() => ""), name).toBe("Weather data by RainViewer");
    }
    await closeMenu(page);
    // The credit shows as the toggle turns on, the frame's age once its index has loaded.
    await truthy(page, `/^Radar ·/.test(document.querySelector("[data-radar-credit]")?.textContent?.trim() ?? "")`, 15_000);
    const note = await textOf(page, "[data-radar-credit]");
    expect.soft(note, "on, the radar says how old its frame is, not a clock time").toMatch(/^Radar · (1 min ago|2 min ago|just now) · Weather data by RainViewer$/);
    await poll(async () => requests.tiles, (n) => n > 0, { timeout: 15_000, what: "the radar's tiles asked for" }).catch(() => {});
    {
      const name = `on, the newest frame's tiles are drawn from the tile host (${JSON.stringify(requests)})`;
      expect.soft(requests.index, name).toBeGreaterThanOrEqual(1);
      expect.soft(requests.tiles, name).toBeGreaterThan(0);
    }
    const mapCredit = await page.locator(".maplibregl-ctrl-attrib").innerHTML({ timeout: 5_000 }).catch(() => "");
    expect.soft(mapCredit, "the map's own credit line names RainViewer too").toContain("rainviewer.com");
    await openMenu(page);
    await toggle.click();
    {
      const name = "off again, the credit goes";
      expect.soft(await pressed(), name).toBe("false");
      expect.soft(await credit.count(), name).toBe(0);
    }

    // An index that is down says so, without an error in the console.
    mode = "down";
    await toggle.click();
    await page.locator(STRIP).getByText(UNAVAILABLE).waitFor({ timeout: 15_000 }).catch(() => {});
    // Said once, in the notice strip under the top bar; the menu's switch stays the reader's choice, on, and says nothing of it (owner, 2026-12-02).
    const said = (selector: string) => page.locator(selector).getByText(UNAVAILABLE).count();
    {
      const name = "with the radar service down only the notice strip says so, the switch stays on, and the page carries on";
      expect.soft(await said("[data-radar]"), `${name}: in the menu`).toBe(0);
      expect.soft(await said(STRIP), `${name}: in the strip`).toBe(1);
      expect.soft(await pressed(), `${name}: pressed`).toBe("true");
      expect.soft(await credit.count(), `${name}: credit`).toBe(0);
      expect.soft(pageErrors(), `${name}: page errors`).toEqual([]);
    }
    // A press turns the layer off for real: no read of the index from it, the notice gone, and nothing asked after.
    const asked = requests.index;
    await toggle.click();
    // Measures time: a window after the press in which the service may not be asked.
    await page.waitForTimeout(1_500);
    {
      const name = "pressed while the service is down, the switch turns the layer off and asks nothing of the service";
      expect.soft(await pressed(), name).toBe("false");
      expect.soft(await said(STRIP), name).toBe(0);
      expect.soft(requests.index, `${name} (reads ${asked} then ${requests.index})`).toBe(asked);
    }
    // On again while it is down, the app retries on its own (from 30 s, backing off): back up, the frame comes with no press.
    await toggle.click();
    await page.locator(STRIP).getByText(UNAVAILABLE).waitFor({ timeout: 15_000 }).catch(() => {});
    const downReads = requests.index;
    // Measures time: a 3 s window between retries in which the service may not be asked.
    await page.waitForTimeout(3_000);
    expect.soft(requests.index, `down, the app does not hammer the service between retries (reads ${downReads} then ${requests.index})`).toBe(downReads);
    mode = "ok";
    await closeMenu(page);
    await truthy(page, `/^Radar ·/.test(document.querySelector("[data-radar-credit]")?.textContent?.trim() ?? "")`, 45_000);
    {
      const name = `with the service back, the app's own retry draws the radar, no press needed (reads ${requests.index})`;
      expect.soft(await credit.count(), name).toBe(1);
      expect.soft(await said(STRIP), name).toBe(0);
    }
    // Not in the smoke's run, which watched for page errors only from the outage on: none in the whole flow.
    expect.soft(pageErrors(), "no uncaught page error").toEqual([]);
  });
});
