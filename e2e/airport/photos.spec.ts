import { expect, test } from "../support/test";
import { LOADED } from "./smoke-helpers";

/**
 * Aircraft photos (Planespotters) on the flight card, ported from scripts/smoke.mjs (as it was at ee508ba) lines 839-889. The page asks our
 * own route (/api/photo/<hex>, which reads the API on the server); it is answered here by a stub, so the checks do
 * not depend on a third party; what they check is how the page uses what it is given. One test: what was asked
 * adds up across the three loads, and the last check reads the card of the one before.
 */

// The smoke's library default: an action on a control that never comes fails in 30 s, not at the test's timeout.
test.use({ actionTimeout: 30_000 });

const API = "/api/photo/";
const PIC = "https://t.plnspttrs.net/00000/stub_280.svg";
const LINK = "https://www.planespotters.net/photo/1/stub-aircraft?utm_source=api";
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="280"><rect width="420" height="280" fill="#789"/></svg>';

test.describe("aircraft photos on the flight card", () => {
  test("a fixture asks for none; with photos=1 the card shows one, credited, asked once by hex; none means no box", async ({ app, page }) => {
    // The route's answer (src/app/api/photo/[hex]/route.ts): `{ photo }`, the five fields the card shows, or null for none.
    const stub = (photo: Record<string, unknown> | null) => page.route(`**${API}*`, (route) => route.fulfill({ json: { photo } }));
    const asked: string[] = [];
    page.on("request", (r) => {
      if (new URL(r.url()).pathname.startsWith(API) || r.url().includes("api.planespotters.net")) asked.push(r.url());
    });
    await page.route(PIC, (route) => route.fulfill({ body: SVG, contentType: "image/svg+xml", headers: { "access-control-allow-origin": "*" } }));
    await stub({ src: PIC, width: 420, height: 280, link: LINK, photographer: "Test Photographer" });

    // The page opens with nothing picked: a flight's card is a pick of a movement's row.
    const card = page.locator("section[aria-label^='Selected flight']");
    const pickRow = async () => {
      await page.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
      await page.locator("#movements-rows button").first().click({ timeout: 30_000 });
      await card.waitFor({ timeout: 30_000 });
    };

    // A fixture does not ask a third party unless `&photos=1` says so.
    await app.open("fixture=1");
    await pickRow();
    // Measures time: a window past the photo's settle (card-photo.tsx SETTLE_MS) in which nothing may be asked.
    await page.waitForTimeout(1_500);
    {
      const name = "a fixture page asks Planespotters for nothing and draws no photo";
      expect.soft([...asked], name).toEqual([]);
      expect.soft(await page.locator("[data-photo]").count(), name).toBe(0);
    }

    await app.open("fixture=1&photos=1");
    await pickRow();
    const figure = page.locator("[data-photo]");
    await figure.waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});
    expect.soft(await figure.isVisible(), "a flight with a photo shows it on the card").toBe(true);
    const link = figure.locator("a").first();
    {
      const name = "the picture links to the photo's page as given, without nofollow";
      expect.soft(await link.getAttribute("href", { timeout: 5_000 }).catch(() => null), name).toBe(LINK);
      expect.soft((await link.getAttribute("rel", { timeout: 5_000 }).catch(() => null)) ?? "", name).not.toContain("nofollow");
    }
    {
      const name = "the picture is the CDN's URL as given, and the photographer is credited in text beside it";
      expect.soft(await figure.locator("img").getAttribute("src", { timeout: 5_000 }).catch(() => null), name).toBe(PIC);
      expect.soft(await figure.locator("figcaption").innerText({ timeout: 5_000 }).catch(() => ""), name).toContain("Test Photographer");
    }
    {
      const name = "the photo is asked for by hex, once";
      expect.soft([...asked], name).toHaveLength(1);
      expect.soft(asked[0] ?? "", name).toMatch(/\/api\/photo\/[0-9a-f]{6}$/);
    }

    // No photo: no figure, and no gap where one would go.
    await page.unroute(`**${API}*`);
    await stub(null);
    const before = await card.boundingBox();
    const answered = page.waitForResponse((r) => new URL(r.url()).pathname.startsWith(API), { timeout: 30_000 }).catch(() => null);
    await app.open("fixture=1&photos=1");
    await pickRow();
    // The route's "none" has come back; the room goes once the card has taken it.
    expect.soft(await answered, "a flight without a photo: the photo route is asked and answers").not.toBeNull();
    await expect.soft(page.locator("[data-photo-room]"), "a flight without a photo: the room kept for one goes").toHaveCount(0, { timeout: 10_000 });
    {
      const name = "a flight without a photo has no photo box";
      expect.soft(await page.locator("[data-photo]").count(), name).toBe(0);
      expect.soft(before, name).not.toBeNull();
    }
  });

  test("a sweep through the rows, each pick under SETTLE_MS after the last, asks for one photo: the last row's", async ({ app, page }) => {
    const asked: string[] = [];
    page.on("request", (r) => {
      if (new URL(r.url()).pathname.startsWith(API)) asked.push(new URL(r.url()).pathname.slice(API.length));
    });
    await page.route(`**${API}*`, (route) => route.fulfill({ json: { photo: { src: PIC, width: 420, height: 280, link: LINK, photographer: "Test Photographer" } } }));
    await page.route(PIC, (route) => route.fulfill({ body: SVG, contentType: "image/svg+xml", headers: { "access-control-allow-origin": "*" } }));
    await app.open("fixture=1&photos=1");
    await page.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
    await expect(page.locator("#movements-rows button").nth(3), "four rows to sweep through").toBeAttached({ timeout: 30_000 });
    // Four rows clicked in one task, 120 ms apart (card-photo.tsx SETTLE_MS is 400), each card's title read as it opens.
    const sweep: { at: number; callsign: string | null }[] = await page.evaluate(async () => {
      const seen: { at: number; callsign: string | null }[] = [];
      const ids: string[] = [];
      for (let i = 0; i < 4; i++) {
        // A row not picked yet: the list re-sorts as a card opens.
        const rows = [...document.querySelectorAll<HTMLButtonElement>("#movements-rows button")];
        const row = rows.find((b) => !ids.includes(b.textContent ?? "")) ?? rows[i];
        ids.push(row.textContent ?? "");
        row.click();
        seen.push({ at: performance.now(), callsign: null });
        // Measures time: the reader's pace through the rows, well under the settle.
        await new Promise((r) => setTimeout(r, 120));
        seen[i].callsign = document.querySelector("section[aria-label^='Selected flight'] h2")?.textContent ?? null;
      }
      return seen;
    });
    const gaps = sweep.slice(1).map((s, i) => Math.round(s.at - sweep[i].at));
    expect(Math.max(...gaps), `each pick came under 400 ms after the last (${gaps.join(", ")} ms)`).toBeLessThan(400);
    const callsigns = sweep.map((s) => s.callsign);
    expect(new Set(callsigns).size, `the sweep opened four flights' cards (${callsigns.join(", ")})`).toBe(4);
    const last = callsigns.at(-1)!;
    const img = page.locator("[data-photo] img");
    await expect(img, "the last row's card shows its photo").toBeVisible({ timeout: 15_000 });
    await expect(page.locator("section[aria-label^='Selected flight'] h2"), "the card is still the last row's").toHaveText(last);
    const hex = ((await img.getAttribute("alt")) ?? "").replace("Photo of aircraft ", "").toLowerCase();
    // Measures time: a window past another settle in which no other photo may be asked for.
    await page.waitForTimeout(1_000);
    expect(asked, `one photo asked for, the last row's (${last}, ${hex})`).toEqual([hex]);
  });
});
