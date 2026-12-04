import type { Locator, Page } from "@playwright/test";
import { type AppPage, steady } from "../support/app";
import { truthy } from "../support/fiber";
import { expect, test } from "../support/test";
import { closeMenu, headText, openMenu } from "../../scripts/lib/sheet.mjs";
import { LOADED } from "./smoke-helpers";

/**
 * The other filters, ported from scripts/smoke.mjs (as it was at ee508ba) lines 460-573: each through the address (the fixture's 29
 * aircraft: 12 taxiing, 3 at gates, 3 holding, 10 arriving, 1 departing; 18 on the ground, 5 Boeing 737s), then a
 * click in the panel, a phone's scrolling panel, the board's filtering, and the military flag on the map.
 */

// The smoke's library default: an action on a control that never comes fails in 30 s, not at the test's timeout.
test.use({ actionTimeout: 30_000 });

const TRACKED = /\d+ of \d+ tracked|\d+ tracked/;

/** Opens the fixture with `query` and waits (never throwing) until the airport's title row carries `wait`. */
async function open(app: AppPage, query: string, wait: RegExp = /\d+\s+of\s+29\s+tracked/): Promise<void> {
  await app.open(`fixture=1&${query}`);
  // The airport's title row carries the counts: "N of 29 tracked".
  await app.page.locator("[data-sheet-head]").first().waitFor({ state: "attached", timeout: 30_000 });
  await truthy(app.page, `new RegExp(${JSON.stringify(wait.source)}).test(document.querySelector("[data-sheet-head]")?.innerText ?? "")`, 30_000);
}

/**
 * The counts in the airport's title row, read with the menu closed (its own title row stands over the airport's);
 * with `want`, waited for (never throwing) first: the counts come with the Diorama's next frame.
 */
async function tracked(page: Page, want?: RegExp): Promise<string> {
  await closeMenu(page);
  if (want)
    await truthy(
      page,
      `new RegExp(${JSON.stringify(want.source)}).test((new RegExp(${JSON.stringify(TRACKED.source)}).exec(document.querySelector("[data-sheet-head]")?.innerText.replace(/\\s+/g, " ") ?? "") ?? [""])[0])`,
      20_000,
    );
  return (TRACKED.exec(await headText(page)) ?? [""])[0];
}

/** The menu open with its filters panel unfolded. */
async function filtersOf(page: Page): Promise<Locator> {
  await openMenu(page);
  const trigger = page.locator("button[aria-label^='Filters']");
  if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click();
  return page.locator("section[aria-label='Filters']");
}

const CASES: [string, string][] = [
  ["state=gate", "3 of 29 tracked"],
  ["state=holding", "3 of 29 tracked"],
  ["state=taxiing,departing", "13 of 29 tracked"],
  ["alt=ground", "18 of 29 tracked"],
  ["alt=ground,low", "24 of 29 tracked"],
  ["speed=fast", "6 of 29 tracked"],
  ["type=B737", "5 of 29 tracked"],
  ["from=SRQ", "1 of 29 tracked"],
  ["to=ATL", "5 of 29 tracked"],
  ["mil=1", "0 of 29 tracked"],
  ["airline=DAL&state=taxiing", "7 of 29 tracked"],
];

test.describe("the filters through the address", () => {
  for (const [query, want] of CASES) {
    test(`filters: ?${query} narrows the traffic`, async ({ app, page }) => {
      await open(app, query, new RegExp(want.replace(/ /g, "\\s+")));
      expect.soft(await tracked(page), `filters: ?${query} narrows the traffic`).toMatch(new RegExp(`^${want}`));
    });
  }
});

test.describe("the filters panel", () => {
  test("a chip in each group, the summary line, the count on the button, the menu's dot, Military only", async ({ app, page }) => {
    await open(app, "airline=DAL");
    const panel = await filtersOf(page);
    for (const group of ["Airline", "Aircraft", "Ground state", "Altitude", "Speed", "From", "To", "Military"]) {
      expect.soft(await panel.getByRole("group", { name: group, exact: true }).count(), `filters: the panel has a ${group} group`).toBe(1);
    }
    await panel.getByRole("button", { name: "Taxiing" }).click();
    await truthy(page, `/7 of 29 aircraft shown/.test(document.querySelector("section[aria-label='Filters']")?.innerText ?? "")`, 20_000);
    // The summary sits on the button that unfolds the panel, beside it in the menu.
    const summary = await page.locator("[data-filter-summary]").innerText({ timeout: 5_000 }).catch(() => "");
    const chosen = await page.locator("button[aria-label^='Filters']").getAttribute("aria-label");
    const both = await tracked(page, /^7 of 29/);
    {
      const name = "filters: a chip in another group narrows further, and the address holds both";
      const params = new URL(page.url()).searchParams;
      expect.soft(both, name).toMatch(/^7 of 29/);
      expect.soft(params.get("state"), name).toBe("taxiing");
      expect.soft(params.get("airline"), name).toBe("DAL");
    }
    expect.soft(summary, "filters: the panel header sums the filters up in one line").toBe("Delta · Taxiing");
    expect.soft(chosen, "filters: the button carries the number of choices").toBe("Filters, 2 chosen");
    expect.soft(await page.locator("[data-open-menu] [data-menu-dot]").count(), "filters: the menu's button carries a dot while filters are on").toBe(1);

    await (await filtersOf(page)).getByRole("button", { name: "Military only" }).click();
    await truthy(page, `/0 of 29 aircraft shown/.test(document.querySelector("section[aria-label='Filters']")?.innerText ?? "")`, 20_000);
    const none = await tracked(page, /^0 of 29/);
    {
      const name = "filters: Military only leaves nothing in the diorama's fixture, and says so in the list";
      expect.soft(none, name).toMatch(/^0 of 29/);
      expect.soft(await page.locator("#movements-list").innerText({ timeout: 5_000 }).catch(() => ""), name).toContain("No aircraft match the filters");
    }
    await (await filtersOf(page)).getByRole("button", { name: "Clear" }).click();
  });
});

test.describe("the filters panel on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("filters: on a phone the full panel scrolls inside the screen rather than running off it", async ({ app, page }) => {
    await app.open("fixture=1");
    await page.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
    await filtersOf(page);
    // The menu's panel is the Sheet: its body scrolls, and the Sheet stays inside the screen.
    const small = await page.evaluate(() => {
      const r = document.querySelector("[data-sheet]")!.getBoundingClientRect();
      const body = document.querySelector("[data-sheet-body]")!;
      return { bottom: Math.round(r.bottom), top: Math.round(r.top), scrolls: body.scrollHeight > body.clientHeight, height: window.innerHeight };
    });
    const name = "filters: on a phone the full panel scrolls inside the screen rather than running off it";
    expect.soft(small.scrolls, `${name} (${JSON.stringify(small)})`).toBe(true);
    expect.soft(small.bottom, name).toBeLessThanOrEqual(small.height);
    expect.soft(small.top, name).toBeGreaterThanOrEqual(0);
  });
});

test.describe("the board's filtering", () => {
  // The board keeps a record of each aircraft, so it filters on what the entry no longer shows too.
  const rows = (page: Page): Promise<string[]> => page.locator("[data-board] li > span:first-child").allInnerTexts();

  test("filters: the board lists only the airline's flights", async ({ app, page }) => {
    await app.open("fixture=sequence&airline=DAL");
    await page.locator("#column-tab-board").waitFor({ timeout: 30_000 });
    await page.locator("#column-tab-board").click();
    await page.locator("[data-board] li").first().waitFor({ timeout: 30_000 }).catch(() => {});
    const dal = await rows(page);
    const name = "filters: the board lists only the airline's flights";
    expect.soft(dal.length, name).toBeGreaterThan(0);
    expect.soft(dal.filter((c) => !c.startsWith("DAL")), name).toEqual([]);
  });

  test("filters: the board filters on the aircraft's type, which its rows do not carry", async ({ app, page }) => {
    await app.open("fixture=sequence");
    await page.locator("#column-tab-board").click({ timeout: 30_000 });
    await page.locator("[data-board] li").first().waitFor({ timeout: 30_000 }).catch(() => {});
    const all = (await rows(page)).length;
    await app.open("fixture=sequence&type=B717");
    await page.locator("#column-tab-board").click({ timeout: 30_000 });
    await page.locator("[data-board] li, [data-board]").first().waitFor({ timeout: 30_000 }).catch(() => {});
    const mds = (await steady(() => rows(page), "the filtered board to hold still", { every: 500 })).length;
    const name = `filters: the board filters on the aircraft's type, which its rows do not carry (${mds} of ${all})`;
    expect.soft(mds, name).toBeGreaterThan(0);
    expect.soft(mds, name).toBeLessThan(all);
  });
});

test.describe("military on the map", () => {
  // The region reads carry the aircraft database's flag, so the Chinooks the recording holds south of Atlanta are
  // the only aircraft left.
  test("filters: on the map military leaves a few of the aircraft in view", async ({ app, page }) => {
    await app.open("fixture=1&mil=1", { hash: "#map=6.5/32.5/-84.9" });
    await truthy(page, `/\\d+ of \\d+ aircraft in view/.test(document.querySelector("[data-sheet-head]")?.textContent ?? "")`, 40_000);
    const header = await headText(page);
    const m = /(\d+) of (\d+) aircraft in view/.exec(header);
    const [shown, total] = m ? [Number(m[1]), Number(m[2])] : [NaN, NaN];
    const name = "filters: on the map military leaves a few of the aircraft in view";
    expect.soft(header, name).toMatch(/(\d+) of (\d+) aircraft in view/);
    expect.soft(shown, `${name} (${header})`).toBeGreaterThan(0);
    expect.soft(shown, `${name} (${header})`).toBeLessThan(total / 2);
  });
});
