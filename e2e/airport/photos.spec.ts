import { SETTLE_MS } from "../../src/components/card-photo";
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
/** Our photo route's bare canonical path, /api/photo/<hex> (aircraft-photo.ts photoRoute: one lower-case hex), as a stub matches it. */
const photoRoute = (url: URL) => /^\/api\/photo\/[0-9a-f]{6}$/.test(url.pathname);
/** A window past the photo's settle (card-photo.tsx SETTLE_MS) in which nothing more may be asked, ms. */
const PAST_SETTLE_MS = SETTLE_MS + 1_100;
/** A shorter one, past the settle of a card already settled once, ms. */
const PAST_ANOTHER_SETTLE_MS = SETTLE_MS + 600;
const PIC = "https://t.plnspttrs.net/00000/stub_280.svg";
const LINK = "https://www.planespotters.net/photo/1/stub-aircraft?utm_source=api";
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="280"><rect width="420" height="280" fill="#789"/></svg>';

test.describe("aircraft photos on the flight card", () => {
  test("a fixture asks for none; with photos=1 the card shows one, credited, asked once by hex; none means no box", async ({ app, page }) => {
    // The route's answer (src/app/api/photo/[hex]/route.ts): `{ photo }`, the five fields the card shows, or null for none.
    const stub = (photo: Record<string, unknown> | null) => page.route(photoRoute, (route) => route.fulfill({ json: { photo } }));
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
    // Measures time: a window past the photo's settle in which nothing may be asked.
    await page.waitForTimeout(PAST_SETTLE_MS);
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
    await page.unroute(photoRoute);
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

  // A card opens and closes on the Diorama's frame (seconds a frame on SwiftShader, so a closed card stays seconds
  // past its settle there): judged where frames come at the display's rate, on the gpu lane.
  test("a sweep through the rows, each card gone under SETTLE_MS after it shows, asks for one photo: the last row's @gpu-only", async ({ app, page }) => {
    const asked: string[] = [];
    page.on("request", (r) => {
      if (new URL(r.url()).pathname.startsWith(API)) asked.push(new URL(r.url()).pathname.slice(API.length));
    });
    await page.route(photoRoute, (route) => route.fulfill({ json: { photo: { src: PIC, width: 420, height: 280, link: LINK, photographer: "Test Photographer" } } }));
    await page.route(PIC, (route) => route.fulfill({ body: SVG, contentType: "image/svg+xml", headers: { "access-control-allow-origin": "*" } }));
    await app.open("fixture=1&photos=1");
    await page.locator(LOADED).first().waitFor({ state: "attached", timeout: 30_000 });
    await expect(page.locator("#movements-rows button").nth(3), "four rows to sweep through").toBeAttached({ timeout: 30_000 });
    // Four rows picked in one task, each card closed as soon as it shows (card-photo.tsx SETTLE_MS): a picked
    // flight's card takes the list's place (the list stays under a card only for a followed flight), so the reader closes
    // each card for the next row, and that closing, like a new pick, ends the photo's wait (usePhoto's cleanup).
    const sweep: { id: string; callsign: string; shown: number; closed: number | null }[] = await page.evaluate(async () => {
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      const card = () => document.querySelector("section[aria-label^='Selected flight']");
      const seen: { id: string; callsign: string; shown: number; closed: number | null }[] = [];
      const ids: string[] = [];
      for (let i = 0; i < 4; i++) {
        // A row not picked yet, waited for frame by frame as the list comes back.
        let row: HTMLButtonElement | undefined;
        for (let f = 0; f < 300 && !row; f++) {
          row = [...document.querySelectorAll<HTMLButtonElement>("#movements-rows button[data-row]")].find((b) => !ids.includes(b.dataset.row!));
          if (!row) await frame();
        }
        if (!row) throw new Error(`no row left to pick after ${ids.length} picks`);
        ids.push(row.dataset.row!);
        const callsign = (row.querySelector("span.truncate")?.firstChild?.textContent ?? "").trim();
        row.click();
        // Its card, waited for frame by frame: the photo's wait starts as the card shows.
        for (let f = 0; f < 300 && card()?.querySelector("h2")?.textContent !== callsign; f++) await frame();
        if (card()?.querySelector("h2")?.textContent !== callsign) throw new Error(`${callsign}'s card never showed`);
        const shown = performance.now();
        let closed: number | null = null;
        if (i < 3) {
          [...card()!.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === "Close")!.click();
          // Gone: the card and its photo's wait with it.
          for (let f = 0; f < 300 && card(); f++) await frame();
          closed = performance.now();
        }
        seen.push({ id: row.dataset.row!, callsign, shown, closed });
      }
      return seen;
    });
    const held = sweep.slice(0, 3).map((s) => Math.round(s.closed! - s.shown));
    expect(Math.max(...held), `each of the first three cards was gone under SETTLE_MS (${SETTLE_MS} ms) after it showed (${held.join(", ")} ms)`).toBeLessThan(SETTLE_MS);
    const callsigns = sweep.map((s) => s.callsign);
    expect(new Set(callsigns).size, `the sweep opened four flights' cards (${callsigns.join(", ")})`).toBe(4);
    const last = callsigns.at(-1)!;
    const img = page.locator("[data-photo] img");
    await expect(img, "the last row's card shows its photo").toBeVisible({ timeout: 15_000 });
    await expect(page.locator("section[aria-label^='Selected flight'] h2"), "the card is still the last row's").toHaveText(last);
    const hex = ((await img.getAttribute("alt")) ?? "").replace("Photo of aircraft ", "").toLowerCase();
    // Measures time: a window past another settle in which no other photo may be asked for.
    await page.waitForTimeout(PAST_ANOTHER_SETTLE_MS);
    expect(asked, `one photo asked for, the last row's (${last}, ${hex}; the sweep's rows ${sweep.map((s) => `${s.callsign} ${s.id} held ${s.closed === null ? "-" : Math.round(s.closed - s.shown)} ms`).join(", ")})`).toEqual([hex]);
  });
});
