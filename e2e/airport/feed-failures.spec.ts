import type { Page, Route } from "@playwright/test";
import { anyApi } from "../support/aircraft";
import { expect, test } from "../support/test";
import { poll, settled } from "../support/app";

/**
 * J20, the page when its own API fails or is slow (feed-health.ts): with no fixture, every `/api/*` answered by
 * a stub (the base map's tiles still load, so only the API fails).
 *
 * - a slow first `/api/traffic` answer: "Reading traffic…" until it comes, never Offline meanwhile;
 * - a 502 (the server has nothing to serve): Offline at once, the lists saying the data can't be reached;
 * - a 503 (or any other failure): not Offline at once, but once no first answer has come for 25 s;
 * - every `/api/*` a 500, on the Diorama and on the map: the page still draws and can be driven, with no uncaught error.
 *
 * The console carries Chrome's own "Failed to load resource" for each stubbed failure: only those are let through.
 */

const READING = "Reading traffic…";
const CANT_REACH = "Flight data can't be reached right now. The page keeps trying on its own.";

test.use({ cleanConsole: false });

/** Only the failed loads the stubs themselves cause. */
const unexpected = (problems: string[]) => problems.filter((p) => !/Failed to load resource: the server responded with a status of 5\d\d/.test(p));

/** Every `/api/*` a `status` (the base map's own tiles still load), except what `routes` answers. */
async function stubAll(page: Page, status: number, routes: Record<string, (route: Route) => Promise<void> | void> = {}): Promise<void> {
  await page.context().route(anyApi, (route) => route.fulfill({ status, json: { error: "stubbed" } }));
  for (const [path, handler] of Object.entries(routes)) await page.route((url) => url.pathname === path, handler);
}

const empty = () => ({ time: Date.now() / 1000, aircraft: [], routes: {} });
const liveDot = (page: Page) => page.locator("[data-live]").filter({ visible: true }).first();

test.describe("the feed failing or slow", () => {
  test("a slow first /api/traffic answer reads as loading, never Offline, until it comes", async ({ page, consoleProblems }) => {
    test.setTimeout(120_000);
    let answered = 0;
    await stubAll(page, 503, {
      "/api/traffic/atl": async (route) => {
        await new Promise((r) => setTimeout(r, 10_000));
        answered = Date.now();
        await route.fulfill({ json: empty() }).catch(() => {});
      },
    });
    await page.goto("/");
    await expect(page.getByText(READING).first(), "the list says traffic is being read").toBeVisible({ timeout: 30_000 });
    expect.soft(answered, "... before the first answer has come").toBe(0);
    expect.soft(await liveDot(page).getAttribute("data-live"), "the LIVE dot is not Offline while the first answer is on its way").not.toBe("offline");
    await expect.soft(page.getByText("No aircraft moving or at the gates.").first(), "once the answer comes, the list says what it holds").toBeVisible({ timeout: 30_000 });
    expect.soft(answered, "... after the answer came").toBeGreaterThan(0);
    await expect.soft(page.getByText(READING), "... and no longer that it is reading").toHaveCount(0);
    expect(unexpected(consoleProblems), "no console problem but the stubs' own failed loads").toEqual([]);
  });

  test("a 502 from /api/traffic is Offline at once, the lists saying the data can't be reached", async ({ page, consoleProblems }) => {
    test.setTimeout(120_000);
    await stubAll(page, 503, { "/api/traffic/atl": (route) => route.fulfill({ status: 502, json: { error: "upstream" } }) });
    const t0 = Date.now();
    await page.goto("/");
    await expect(liveDot(page), "the LIVE dot goes Offline").toHaveAttribute("data-live", "offline", { timeout: 20_000 });
    expect.soft(Date.now() - t0, "... at the first failed poll, not after the 25 s a first answer is waited for").toBeLessThan(20_000);
    await expect.soft(page.getByText(CANT_REACH).first(), "the list says the data can't be reached").toBeVisible({ timeout: 10_000 });
    expect(unexpected(consoleProblems), "no console problem but the stubs' own failed loads").toEqual([]);
  });

  test("a 503 from /api/traffic is not Offline at once, only once no first answer has come for 25 s", async ({ page, consoleProblems }) => {
    test.setTimeout(120_000);
    await stubAll(page, 503);
    await page.goto("/");
    await expect(page.getByText(READING).first(), "the list says traffic is being read").toBeVisible({ timeout: 30_000 });
    expect.soft(await liveDot(page).getAttribute("data-live"), "a 503 is not Offline at once").not.toBe("offline");
    await expect.soft(liveDot(page), "Offline once no first answer has come for 25 s").toHaveAttribute("data-live", "offline", { timeout: 45_000 });
    await expect.soft(page.getByText(CANT_REACH).first(), "... the list saying the data can't be reached").toBeVisible({ timeout: 10_000 });
    expect(unexpected(consoleProblems), "no console problem but the stubs' own failed loads").toEqual([]);
  });

  for (const where of [
    { name: "the Diorama", path: "/" },
    { name: "the World map", path: "/#map=7/33.6/-84.4" },
  ]) {
    test(`every /api/* a 500 on ${where.name}: the page draws and can be driven, with no uncaught error`, async ({ app, page, consoleProblems }) => {
      test.setTimeout(120_000);
      await stubAll(page, 500);
      await page.goto(where.path);
      await expect(app.pickerButton, "the header's airport picker shows").toBeVisible({ timeout: 60_000 });
      // Judged once the page's own reads have met the 500s.
      await poll(async () => consoleProblems.filter((p) => / status of 500/.test(p)).length, (n) => n > 0, { timeout: 30_000, what: "a read answered 500" });
      await settled(page);
      const canvas = page.locator("canvas").filter({ visible: true }).first();
      await expect.soft(canvas, "a canvas draws").toBeVisible();
      await app.pickerButton.click();
      await expect.soft(page.getByRole("combobox", { name: /Search airports/ }), "the picker opens").toBeVisible({ timeout: 10_000 });
      await page.keyboard.press("Escape");
      expect(unexpected(consoleProblems), "no console problem but the stubs' own failed loads").toEqual([]);
    });
  }
});
