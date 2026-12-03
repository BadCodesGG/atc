import { expect, test } from "../support/test";
import { noRadar, openMenu } from "./chrome";

/**
 * The Sheet's title row in a short landscape window (800x494, the Sheet docked at the right): a long airport name
 * never runs under the counts or the row's buttons, and is shown whole in the Sheet under it; the row's text takes
 * the pointer, and Radar in the menu takes a real click. Ported from scripts/smoke-title-row.mjs.
 */

/** The longest names built, which is what the check is for (src/lib/airports.ts), each in the theme that gives the title the most room taken. */
const CASES: [string, string][] = [
  ["atl", "light"],
  ["atl", "dark"],
  ["bwi", "light"],
  ["bwi", "satellite"],
  ["msp", "light"],
  ["bos", "light"],
  ["fll", "light"],
];

const HEAD = "section[aria-label='Airport'] [data-sheet-head]";

test.use({ viewport: { width: 800, height: 494 } });

test.describe("the Sheet's title row at 800x494", () => {
  for (const [code, theme] of CASES) {
    test(`${code.toUpperCase()} ${theme}: the title, its counts and the airport's name fit the row`, async ({ app, page }) => {
      await app.open(`fixture=1&airport=${code}${theme === "light" ? "" : `&theme=${theme}`}`, { hold: false });
      await page.locator("section[aria-label='Airport'] .counts").first().waitFor({ timeout: 30_000 });
      await page.waitForTimeout(800);
      const row = await page.evaluate((HEAD) => {
        const head = document.querySelector(HEAD)!;
        const box = (el: Element | null) => el && el.getBoundingClientRect();
        const [title, sub] = [box(head.querySelector("h2"))!, box(head.querySelector("p"))];
        const buttons = [...head.querySelectorAll("button")].map((b) => b.getBoundingClientRect()).filter((r) => r.width > 0);
        const counts = box(document.querySelector("section[aria-label='Airport'] .counts"))!;
        const name = document.querySelector("section[aria-label='Airport'] .counts")!.previousElementSibling!;
        return {
          title: title.right,
          sub: sub && { left: sub.left, right: sub.right, top: sub.top },
          titleBottom: title.bottom,
          buttonsLeft: Math.min(Infinity, ...buttons.map((r) => r.left)),
          headRight: box(head)!.right,
          countsTop: counts.top,
          name: name.textContent,
          nameWhole: name.scrollWidth <= name.clientWidth + 0.5 && name.getBoundingClientRect().bottom <= counts.top + 0.5,
        };
      }, HEAD);
      const detail = JSON.stringify(row);
      expect.soft(row.title <= row.buttonsLeft && (!row.sub || row.sub.right <= row.buttonsLeft) && row.buttonsLeft <= row.headRight, `the Sheet's title and its counts end before the row's buttons, inside the row: ${detail}`).toBe(true);
      expect.soft((!row.sub || row.sub.top >= row.titleBottom - 0.5) && row.nameWhole, `the counts under the title, and the airport's name whole above the counts under the row: ${detail}`).toBe(true);
    });
  }

  test("on the map: the subtitle takes the pointer, and Radar in the menu takes a real click", async ({ app, page }) => {
    // The radar's frames come from a third party; this is only about whether the toggle can be clicked.
    await noRadar(page);
    await app.open("fixture=1", { hash: "#map=6.5/33.5/-84.4", hold: false });
    await app.waitForMap(30_000);
    await page.locator("[data-sheet-head] p").first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1500);
    const hit = await page.evaluate(() => {
      const subtitle = document.querySelector("[data-sheet-head] p")!;
      const r = subtitle.getBoundingClientRect();
      return { subtitle: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("p") === subtitle, text: subtitle.textContent };
    });
    expect.soft(hit.subtitle, `the Sheet's subtitle is the element under its own centre, so its tooltip and its text selection work: ${JSON.stringify(hit)}`).toBe(true);
    await openMenu(page);
    const toggle = page.locator("[data-radar] button");
    const toggleHit = await toggle.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { toggle: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("button") === el, box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] };
    });
    expect.soft(toggleHit.toggle, `Radar in the menu is the element under its own centre: ${JSON.stringify(toggleHit)}`).toBe(true);
    await toggle.click({ timeout: 5_000 });
    await expect(toggle, "a real click on Radar in the menu turns it on").toHaveAttribute("aria-pressed", "true");
  });
});
