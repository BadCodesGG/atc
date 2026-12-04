import type { Page } from "@playwright/test";
import { expect, test } from "../support/test";
import { closeMenu, GLOBE, noRadar, openMenu, settled } from "./chrome";

/**
 * The menu (J4): the filters (a group past FOLD_AT = 8 chips folded behind "Show all N", "Show fewer" folding it again,
 * a chosen chip always shown; the readout, the address and Clear), alerts, radar, the map style, the graphics entry
 * and the view group. At 1440x900 (docked) and 390x844 (in the Sheet).
 */

/** Chips shown in a folded group before "Show all" (filter-control.tsx FOLD_AT). */
const FOLD_AT = 8;

const filtersPanel = (page: Page) => page.locator("section[aria-label='Filters']");
const group = (page: Page, title: string) => filtersPanel(page).getByRole("group", { name: title, exact: true });
const chips = (page: Page, title: string) => group(page, title).locator("button[aria-pressed]");

async function openFilters(page: Page) {
  await openMenu(page);
  await page.locator("section[aria-label='Menu'] button[aria-label^='Filters']").click();
  await expect(filtersPanel(page)).toBeVisible();
}

for (const [name, viewport] of [["1440x900", { width: 1440, height: 900 }], ["390x844", { width: 390, height: 844 }]] as const) {
  test.describe(`the menu at ${name}`, () => {
    test.use({ viewport });

    test("the filters fold a long group at 8, Show all and Show fewer, and a chosen chip stays shown", async ({ app, page }) => {
      // ATL's frozen recording: 9 aircraft families in the Aircraft group, one past the fold (7 airlines, which do not
      // fold). The World map is no stage for it: its sky moves on, and below zoom 5.5 it draws no aircraft at all.
      await app.open("fixture=1", { hold: false });
      await app.waitForDiorama();
      await openFilters(page);
      const title = "Aircraft";
      const families = chips(page, title);
      const all = group(page, title).getByRole("button", { name: /^Show all \d+$/ });
      await expect(all, `the ${title} group, past 8, folds`).toBeVisible();
      const total = Number(/\d+/.exec((await all.innerText()) ?? "")![0]);
      expect(total, "Show all names every family").toBeGreaterThan(FOLD_AT);
      await expect(families, "folded, 8 chips show").toHaveCount(FOLD_AT);
      await expect(all).toHaveAttribute("aria-expanded", "false");
      await all.click();
      await expect(families, "Show all shows every one").toHaveCount(total);
      const fewer = group(page, title).getByRole("button", { name: "Show fewer" });
      await expect(fewer).toHaveAttribute("aria-expanded", "true");
      // A chip past the fold, chosen, then the group folded again: it stays, after the first 8.
      const last = families.nth(total - 1);
      const lastName = (await last.innerText()).replace(/\s*\d+$/, "").trim();
      await last.click();
      await expect(last).toHaveAttribute("aria-pressed", "true");
      await fewer.click();
      await expect(families, "folded again, the 8 and the chosen one show").toHaveCount(FOLD_AT + 1);
      await expect(families.filter({ hasText: lastName }), "the chosen chip is among them").toHaveAttribute("aria-pressed", "true");
    });

    test("on the World map, the groups are of the aircraft in view, and a long one folds", async ({ app, page }) => {
      // From zoom 5.5 the map draws the recorded regions round ATL: dozens of airlines in view (atc-app.tsx reads
      // the map's subjects in view for the options there).
      await app.open("fixture=1", { hash: "#map=6.5/33.6/-84.4", hold: false });
      await app.waitForMap();
      await openFilters(page);
      const all = group(page, "Airline").getByRole("button", { name: /^Show all \d+$/ });
      await expect(all, "the map's Airline group, past 8, folds").toBeVisible({ timeout: 30_000 });
      expect(Number(/\d+/.exec(await all.innerText())![0]), "Show all names more than the fold").toBeGreaterThan(FOLD_AT);
      await expect(chips(page, "Airline"), "folded, 8 chips show").toHaveCount(FOLD_AT);
    });

    test("a filter narrows the count, is written in the address, and Clear takes it off", async ({ app, page }) => {
      await app.open("fixture=1", { hold: false });
      await app.waitForDiorama();
      await openFilters(page);
      const readout = filtersPanel(page).locator("p[aria-live]");
      await expect(readout).toHaveText(/^[\d,]+ aircraft$/);
      const total = Number((await readout.innerText()).replace(/\D/g, ""));
      await chips(page, "Airline").first().click();
      await expect(readout, "the count says how many the filter leaves").toHaveText(new RegExp(`^[\\d,]+ of ${total.toLocaleString("en-US")} aircraft shown$`));
      await expect.poll(() => new URL(page.url()).search, { message: "the filter is in the address" }).toMatch(/[?&](al|airline|airlines)=/);
      await expect(page.locator("[data-open-menu]"), "the menu's button says a filter is on").toHaveAttribute("aria-label", "Menu, filters on");
      await filtersPanel(page).getByRole("button", { name: "Clear" }).click();
      await expect(readout).toHaveText(`${total.toLocaleString("en-US")} aircraft`);
      await expect(page.locator("[data-open-menu]")).toHaveAttribute("aria-label", "Menu");
    });

    test("map style, graphics, alerts and the view group are there and work", async ({ app, page }) => {
      await app.open("fixture=1", { hold: false });
      await app.waitForDiorama();
      await openMenu(page);
      const menu = page.locator("section[aria-label='Menu']");
      await menu.getByRole("group", { name: "Map style" }).getByRole("button", { name: "Dark", exact: true }).click();
      await expect(app.main, "Dark themes the page").toHaveAttribute("data-theme", "dark");
      await expect.poll(() => new URL(page.url()).searchParams.get("theme"), { message: "and the address" }).toBe("dark");
      const graphics = menu.getByRole("group", { name: "Graphics" });
      for (const tier of ["Low", "Medium", "High"]) await expect(graphics.getByRole("button", { name: tier, exact: true }), `the graphics entry offers ${tier}`).toBeVisible();
      await graphics.getByRole("button", { name: "Low", exact: true }).click();
      await expect(graphics.getByRole("button", { name: "Low", exact: true }), "a tier pressed is the one chosen").toHaveAttribute("aria-pressed", "true");
      await expect(menu.locator("[data-alerts]"), "the alerts entry is in the menu").toBeVisible();
      // The view group turns the Diorama: the map under it follows its bearing.
      const bearing = () => page.evaluate(`${GLOBE}.map.getBearing()`) as Promise<number>;
      const before = await bearing();
      await menu.getByRole("button", { name: "Turn right", exact: true }).click();
      await expect.poll(bearing, { message: "Turn right turns the view", timeout: 10_000 }).not.toBeCloseTo(before, 1);
      await closeMenu(page);
    });

    test("on the World map: the radar toggles, and Reset view goes back to the airport", async ({ app, page }) => {
      await noRadar(page);
      await app.open("fixture=1", { hash: "#map=7/33.6/-84.4", hold: false });
      await app.waitForMap();
      await openMenu(page);
      const radar = page.locator("[data-radar] button");
      await expect(radar).toHaveAttribute("aria-pressed", "false");
      await radar.click();
      await expect(radar, "Radar on").toHaveAttribute("aria-pressed", "true");
      // With no current frame from the service, the notice strip alone says so; the menu's switch stays the reader's
      // choice, on, and says nothing of it (use-radar.ts, notice-strip.tsx; owner, 2026-12-02).
      const notice = page.locator("[data-top-chrome] [role='status']").getByText("Radar unavailable right now");
      await expect(notice, "with no frame from the service, the notice strip says so").toHaveCount(1, { timeout: 15_000 });
      await expect(page.locator("[data-radar]"), "and the menu's switch does not").not.toContainText(/unavailable/i);
      await radar.click();
      await expect(radar, "and off").toHaveAttribute("aria-pressed", "false");
      await expect(notice, "off, the notice goes").toHaveCount(0);
      await page.getByRole("button", { name: "Reset view" }).click();
      await expect(app.main, "Reset view lands on the airport's Diorama").not.toHaveAttribute("data-on-map", { timeout: 60_000 });
      await settled(page);
    });
  });
}
