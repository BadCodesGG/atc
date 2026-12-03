import { closeMenu, headText, openMenu } from "../../scripts/lib/sheet.mjs";
import { type AppPage, poll } from "../support/app";
import { expect, test } from "../support/test";

/**
 * The airline filter, ported from scripts/smoke.mjs (as it was at ee508ba) lines 379-458: the airline choice narrows the counts and the
 * movements list, lives in the address, fades the rest in the Diorama (which still draws), Escape and Clear; a
 * link carrying it opens the same way, a bad code dropped; and on the World map the Sheet's title row counts
 * the aircraft in view that pass. The fixture is Atlanta's frozen moment: 29 aircraft, 17 of them Delta. (The
 * other filters, smoke.mjs 460-573 at ee508ba, are another spec's.) Each smoke check keeps its name, as the message of an
 * expect.soft.
 */

/** The share of the canvas's pixels unlike its commonest colour that counts as a picture: a flat fill is about 0. */
const DRAWN = 0.05;

/**
 * What the Diorama's canvas shows: the smoke's measure (a screenshot of the canvas's box, which a flat frame
 * compresses to almost nothing: more than 20 000 bytes is a picture) and app.detail's share of its pixels.
 */
async function canvasDraws(app: AppPage): Promise<{ bytes: number; detail: number }> {
  const canvas = app.page.locator("[role='application'] canvas");
  const box = await canvas.boundingBox({ timeout: 30_000 });
  const shot = box ? await app.page.screenshot({ clip: box, timeout: 30_000, animations: "allow", caret: "initial" }) : Buffer.alloc(0);
  const detail = await app.detail(canvas.first());
  return { bytes: shot.length, detail };
}

test.describe("filters: the airline", () => {
  test("narrows the counts and the list, lives in the address, Escape and Clear", async ({ app, page, consoleProblems }) => {
    test.setTimeout(300_000);
    await app.open("fixture=1");
    await app.waitForDiorama(30_000);
    // The filters are in the menu, and the counts in the airport's title row, which the menu's own stands over.
    const trigger = page.locator("button[aria-label^='Filters']");
    const panel = page.locator("section[aria-label='Filters']");
    const filters = async () => {
      await openMenu(page);
      if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click();
    };
    // The title row's counts are the Diorama's, taken as it draws: a software GPU on a busy machine draws a frame
    // seconds after the filter changed, so the counts are read once they say what is wanted, or after 20 s.
    const tracked = async (want: RegExp): Promise<string> => {
      await closeMenu(page);
      return poll(() => headText(page), (t) => want.test(t), { timeout: 20_000, what: `the title row to read ${want}` }).catch(() => headText(page));
    };
    const unfiltered = await tracked(/Live 29 tracked/);
    await openMenu(page);
    const nothing = "filters: nothing is filtered at first";
    expect.soft(await trigger.getAttribute("aria-label"), `${nothing} (the button)`).toBe("Filters");
    expect.soft(unfiltered, `${nothing} (29 tracked)`).toMatch(/\b29 tracked/);
    expect.soft(unfiltered, `${nothing} (not "of 29")`).not.toMatch(/ of 29/);
    await filters();
    const lists = "filters: the button opens a panel that lists the airlines in the traffic with their counts";
    await expect.soft(panel, `${lists} (the panel)`).toBeVisible();
    await expect.soft(panel.getByRole("button", { name: /^Delta\s*17$/ }), `${lists} (Delta 17)`).toHaveCount(1);
    await panel.getByRole("button", { name: /^Delta/ }).click();
    // A software GPU draws a frame slowly, and the chrome catches up on the next one.
    await expect.soft(page, "filters: choosing Delta writes it into the address").toHaveURL((u) => u.searchParams.get("airline") === "DAL", { timeout: 20_000 });
    await expect.soft(panel, "filters: the panel says how many are shown").toContainText(/17 of 29 aircraft shown/, { timeout: 20_000, useInnerText: true });
    const narrowed = await tracked(/17 of 29 tracked/);
    expect.soft(narrowed, "filters: the counts say what is shown of the whole").toMatch(/17 of 29 tracked/);
    const callsigns = await page.locator("#movements-list li button").evaluateAll((els) => els.map((e) => (e as HTMLElement).innerText.trim().split(" ")[0].split(String.fromCharCode(10))[0]));
    const onlyDelta = "filters: the movements list holds only Delta flights";
    expect.soft(callsigns.length, `${onlyDelta} (rows)`).toBeGreaterThan(0);
    expect.soft(callsigns.filter((c) => !c.startsWith("DAL")), `${onlyDelta} (no other airline)`).toEqual([]);
    // Escape closes the menu, the filters with it, and gives the focus back to what had it: the menu's button,
    // opened here by a real press (which focuses it) rather than a scripted click (which leaves the focus where it was).
    await page.locator("[data-open-menu]").click();
    await page.locator("section[aria-label='Menu']").waitFor();
    await filters();
    await page.keyboard.press("Escape");
    const escape = "filters: Escape closes the menu with the panel and gives the menu's button its focus";
    await expect.soft(page.locator("section[aria-label='Menu']"), `${escape} (the menu closed)`).toHaveCount(0, { timeout: 5_000 });
    // The focus goes back in the next frame, which a software GPU on a busy machine can take a while to draw.
    await expect.soft(page.locator("[data-open-menu]"), `${escape} (the focus)`).toBeFocused({ timeout: 5_000 });
    // The diorama fades what is filtered out rather than dropping it, so its canvas still draws.
    const { bytes, detail } = await canvasDraws(app);
    expect.soft(bytes, "filters: the diorama still draws (screenshot bytes)").toBeGreaterThan(20_000);
    expect.soft(detail, "filters: the diorama still draws (share of pixels unlike the commonest)").toBeGreaterThan(DRAWN);
    await filters();
    await panel.getByRole("button", { name: "Clear" }).click();
    const clear = "filters: Clear takes the filter out of the address and the counts";
    await expect.soft(panel, `${clear} (the panel)`).not.toContainText(/of 29 aircraft shown/, { timeout: 20_000, useInnerText: true });
    const cleared = await tracked(/Live 29 tracked/);
    expect.soft(new URL(page.url()).searchParams.has("airline"), `${clear} (the address)`).toBe(false);
    expect.soft(cleared, `${clear} (29 tracked)`).toMatch(/\b29 tracked/);
    expect.soft(cleared, `${clear} (not "of 29")`).not.toMatch(/ of 29/);
    expect.soft(consoleProblems, "filters: console stays clean").toEqual([]);
  });

  test("a link carrying an airline opens filtered, a bad code dropped", async ({ app, page }) => {
    // A link that carries the filter opens filtered, with the right button state.
    await app.open("fixture=1&airline=dal,xx,UAL");
    await app.waitForDiorama(30_000);
    const name = "filters: a link carrying an airline opens filtered, a bad code dropped";
    await expect.soft(page.locator("body"), `${name} (19 of 29 tracked shows)`).toContainText(/19\s+of\s+29\s+tracked/, { timeout: 20_000, useInnerText: true });
    const text = await headText(page);
    await openMenu(page);
    const label = await page.locator("button[aria-label^='Filters']").getAttribute("aria-label");
    expect.soft(label, `${name} (the button)`).toBe("Filters, 2 chosen");
    expect.soft(text, `${name} (the title row)`).toMatch(/19\s+of\s+29\s+tracked/);
  });

  test("on the map the Sheet's title row counts the aircraft in view that pass", async ({ app, page }) => {
    // On the world map the filter narrows the aircraft in view, and the Sheet's title row says so.
    await app.open("fixture=1&airline=DAL", { hash: "#map=8/33.64/-84.43" });
    await app.waitForMap(30_000).catch(() => {});
    const name = "filters: on the map the Sheet's title row counts the aircraft in view that pass";
    await expect.soft(page.locator("[data-sheet-head]").first(), name).toContainText(/\d+ of \d+ aircraft in view/, { timeout: 30_000 });
    const header = await headText(page);
    expect.soft(header, name).toMatch(/\d+ of \d+ aircraft in view/);
  });
});
