import type { Page } from "@playwright/test";
import { type AppPage, steady } from "../support/app";
import { truthy } from "../support/fiber";
import { expect, test } from "../support/test";
import { openMenu } from "../../scripts/lib/sheet.mjs";
import { askedCount, boxes, clashesOf, LOADED, notes, recorder } from "./smoke-helpers";

/**
 * Browser alerts, ported from scripts/smoke.mjs (as it was at ee508ba) lines 963-1048: opt-in from the bell, never asked on load, each
 * event notified once. The Notification API is replaced by a recorder (smoke-helpers.ts `recorder`, an init
 * script), and "?alerts=" plays a scripted run of traffic through the detector.
 */

// The smoke's library default: an action on a control that never comes fails in 30 s, not at the test's timeout.
test.use({ actionTimeout: 30_000 });

/** Opens the fixture with `query` (from "&", or "") and the recorder in place of the Notification API. */
async function open(app: AppPage, query: string, permission: string | null, opted: boolean): Promise<void> {
  await app.page.addInitScript(recorder(permission, opted));
  await app.open(`fixture=1${query}`);
  await app.page.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
}

// The bell's home is the menu: its Alerts group says whether they are on, and the menu's button carries a dot while they are.
const bell = (page: Page) => page.locator("[data-alerts]");
const dot = (page: Page) => page.locator("[data-open-menu] [data-menu-dot]").count();
const state = (page: Page) => bell(page).getAttribute("data-alerts", { timeout: 5_000 }).catch(() => null);

test.describe("browser alerts", () => {
  // Opt-in: nothing is asked or said on load; the one button asks, and then it is on.
  test("opt-in: nothing asked on load, one button asks and turns them on, one takeoff notified once, off again", async ({ app, page }) => {
    await open(app, "&alerts=takeoff", "default", false);
    // Measures time: a 3 s window after load in which nothing may be asked or notified.
    await page.waitForTimeout(3_000);
    {
      const name = "alerts: nothing is asked of the browser or notified on load";
      expect.soft(await askedCount(page), name).toBe(0);
      expect.soft(await notes(page), name).toEqual([]);
    }
    expect.soft(await dot(page), "alerts: the menu's button has no dot while they are off").toBe(0);
    await openMenu(page);
    {
      const name = "alerts: the bell is off and says so";
      expect.soft(await state(page), name).toBe("off");
      expect.soft(await bell(page).getAttribute("aria-label", { timeout: 5_000 }).catch(() => null), name).toBe("Alerts, off");
    }
    {
      const name = "alerts: the panel says what they are and offers to turn them on";
      expect.soft(await page.locator("[data-alerts-message]").innerText({ timeout: 5_000 }).catch(() => ""), name).toContain("pushes back, takes off or lands");
      expect.soft(await page.getByRole("button", { name: "Turn on alerts" }).count(), name).toBe(1);
    }
    await page.getByRole("button", { name: "Turn on alerts" }).click();
    await truthy(page, `document.querySelector("[data-alerts]")?.getAttribute("data-alerts") === "on"`, 5_000);
    {
      const name = "alerts: the click asks the browser once and turns them on";
      expect.soft(await askedCount(page), name).toBe(1);
      expect.soft(await state(page), name).toBe("on");
    }
    expect.soft(await dot(page), "alerts: the menu's button carries a dot while they are on").toBe(1);
    await truthy(page, "window.__notes.length > 0", 8_000);
    // Measures time: the polls that follow the takeoff, in which it must not be notified again.
    await page.waitForTimeout(2_500);
    expect.soft(await notes(page), "alerts: the scripted takeoff is notified once, however many polls follow it").toEqual(["AAL200 has taken off"]);
    await page.getByRole("button", { name: "Turn off alerts" }).click();
    await truthy(page, `document.querySelector("[data-alerts]")?.getAttribute("data-alerts") === "off"`, 5_000);
    expect.soft(await state(page), "alerts: Turn off alerts turns them off").toBe("off");
  });

  // Each kind, from a page that has opted in: exactly one notification, with the words for it.
  for (const [kind, title] of [
    ["pushback", "DAL100 is pushing back"],
    ["takeoff", "AAL200 has taken off"],
    ["landing", "UAL300 has landed"],
    ["emergency", "SWA400 is squawking 7700"],
    ["military", "Military aircraft in the area"],
  ]) {
    test(`alerts: ${kind} is notified exactly once`, async ({ app, page }) => {
      await open(app, `&alerts=${kind}`, "granted", true);
      // Pushback's script waits out thirty-odd steps before the aircraft moves, which a software GPU can stretch past ten seconds.
      await truthy(page, "window.__notes.length > 0", 30_000);
      // Measures time: the polls that follow it, in which it must not be notified again.
      await page.waitForTimeout(3_000);
      expect.soft(await notes(page), `alerts: ${kind} is notified exactly once`).toEqual([title]);
    });
  }

  test("alerts: all five kinds, in turn, once each", async ({ app, page }) => {
    await open(app, "&alerts=all", "granted", true);
    // Sixty-odd steps a quarter second apart, which a software GPU can stretch past twenty seconds.
    await truthy(page, "window.__notes.length >= 5", 40_000);
    // Measures time: the polls that follow the fifth, in which none may be notified again.
    await page.waitForTimeout(2_000);
    expect.soft(await notes(page), "alerts: all five kinds, in turn, once each").toHaveLength(5);
  });

  // Where the browser will not do it, the control says so plainly and offers nothing to press.
  for (const [permission, want, words] of [
    ["denied", "blocked", "Notifications are blocked for this site."],
    [null, "unsupported", "This browser does not support notifications"],
  ] as const) {
    test(`alerts: ${want} says so plainly, with no button to turn them on`, async ({ app, page }) => {
      await open(app, "", permission, true);
      await openMenu(page);
      const name = `alerts: ${want} says so plainly, with no button to turn them on`;
      expect.soft(await state(page), name).toBe(want);
      expect.soft((await page.locator("[data-alerts-message]").innerText({ timeout: 5_000 }).catch(() => "")).startsWith(words), `${name}: the message starts "${words}"`).toBe(true);
      expect.soft(await page.locator("[data-alerts] [role='group'] button").count(), name).toBe(0);
    });
  }

  // The bell sits in the menu, behind the top bar's menu button: at the narrowest wide layout, in the theme with
  // the widest type, the bar's picker, search and menu buttons clear each other, and the open menu shows the bell.
  test.describe("at 1280 in the satellite theme", () => {
    test.use({ viewport: { width: 1280, height: 720 } });

    test("alerts: at 1280 the top bar's picker, search and menu clear each other, and the menu holds the bell", async ({ app, page }) => {
      await app.open("fixture=1&theme=satellite");
      await page.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
      const b = await steady(() => boxes(page, { picker: "[data-top-bar] > :first-child", search: "[data-open-search]", menu: "[data-open-menu]" }), "the top bar's boxes to hold still");
      await openMenu(page);
      const name = "alerts: at 1280 the top bar's picker, search and menu clear each other, and the menu holds the bell";
      expect.soft(Object.keys(b).filter((k) => !b[k as keyof typeof b]), `${name}: missing`).toEqual([]);
      expect.soft(clashesOf(b), `${name}: overlapping (${JSON.stringify(b)})`).toEqual([]);
      expect.soft(await bell(page).isVisible(), `${name}: the bell`).toBe(true);
    });
  });
});
