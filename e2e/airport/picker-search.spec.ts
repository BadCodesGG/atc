import { searchFor } from "../../scripts/lib/sheet.mjs";
import { expect, test } from "../support/test";
import { settled } from "../support/app";

/**
 * The airport picker and search, ported from scripts/smoke.mjs (as it was at ee508ba) lines 325-377: choosing PIT loads it, keeps the
 * fixture in the address, and with no recorded traffic says so in one line (325-342); a gate from the search
 * is named where the camera stops, `?airport=dfw&flight=` opens DFW with the flight selected, and on the map a
 * gate at the airport already chosen lands on the Diorama (344-377). (A flight found elsewhere is
 * e2e/follow/remote-flight.spec.ts's.) Each smoke check keeps its name, as the message of an expect.soft.
 */

test.describe("the airport picker", () => {
  test("choosing PIT loads it, keeps the fixture, and says there is no traffic in one line", async ({ app, page }) => {
    await app.open("fixture=1");
    await app.waitForDiorama(30_000);
    await page.getByRole("button", { name: /change airport/ }).click();
    const search = page.getByRole("combobox", { name: /Search airports/ });
    await search.fill("pit");
    await search.press("Enter");
    const switches = "the picker switches to PIT, in the header and the address";
    await expect.soft(page, `${switches} (airport=pit)`).toHaveURL(/airport=pit/, { timeout: 10_000 });
    await expect.soft(page.locator(".atc-title"), `${switches} (the header)`).toContainText("PIT", { timeout: 30_000, useInnerText: true });
    expect.soft(page.url(), `${switches} (fixture=1 kept)`).toContain("fixture=1");

    const list = page.locator("#movements-list");
    const oneLine = "with no traffic, one plain line and no zero pills";
    await expect.soft(list, `${oneLine} (No aircraft)`).toContainText(/No aircraft/, { timeout: 30_000, useInnerText: true });
    const empty = await list.innerText({ timeout: 5_000 }).catch(() => "");
    expect.soft(empty, `${oneLine} (no "at gates")`).not.toMatch(/at gates/);
    await expect.soft(page.locator("#column-tab-movements"), `${oneLine} (no count on the tab)`).not.toHaveText(/\d/, { useInnerText: true });
  });
});

test.describe("search", () => {
  test("a gate is named where the camera stops; ?airport=&flight= opens that airport with the flight; a gate from the map lands on the Diorama", async ({ app, page }) => {
    test.setTimeout(300_000);
    const card = page.locator("section[aria-label^='Selected flight']");
    await app.open("fixture=1");
    await app.waitForDiorama(30_000);
    const box = page.locator("#atc-search");
    await searchFor(page, "B12");
    const gateNamed = "a gate from the search is named where the camera stops";
    await expect.soft(page.locator("[role='option']", { hasText: "Gate B12" }).first(), `${gateNamed} (the search offers Gate B12)`).toBeVisible({ timeout: 5_000 });
    await box.press("Enter");
    // The name shows once the camera has stopped there.
    await expect
      .soft
      .poll(
        () =>
          page
            .locator("[data-search-place]")
            .evaluate((el: HTMLElement) => ({ text: el.textContent, visible: el.style.visibility !== "hidden" }), undefined, { timeout: 1_000 })
            .catch(() => null),
        { message: gateNamed, timeout: 20_000 },
      )
      .toEqual({ text: "Gate B12", visible: true });

    await app.open("fixture=1&airport=dfw&flight=AAL972");
    await page.locator(".atc-title", { hasText: "DFW" }).waitFor({ timeout: 30_000 });
    await card.waitFor({ timeout: 30_000 });
    const opensDfw = "?airport=dfw&flight= opens DFW with that flight selected, and drops the flight from the address";
    await expect.soft(card.locator("h2"), `${opensDfw} (the card)`).toHaveText("AAL972", { timeout: 10_000 });
    await expect.soft(page, `${opensDfw} (the address)`).not.toHaveURL(/flight=/);

    // On the map, a gate at the airport already chosen lands on the diorama and goes there.
    await app.open("fixture=1", { hash: "#map=6.5/33.5/-84.4" });
    await app.waitForMap(30_000).catch(() => {});
    await settled(page);
    await searchFor(page, "B12");
    await page.locator("[role='option']", { hasText: "Gate B12" }).first().waitFor({ timeout: 10_000 }).catch(() => {});
    await box.press("Enter");
    const fromMap = "on the map, a gate here lands on the diorama and names the gate";
    await expect.soft(app.main, `${fromMap} (off the map)`).not.toHaveAttribute("data-on-map", { timeout: 60_000 });
    await expect.soft(page.locator("[data-search-place]"), `${fromMap} (the gate named)`).toHaveText("Gate B12", { timeout: 60_000 });
  });
});
