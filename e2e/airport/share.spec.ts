import { closeMenu, openMenu } from "../../scripts/lib/sheet.mjs";
import { AppPage, poll } from "../support/app";
import { dioramaRigModeNow } from "../support/fiber";
import { watchConsole } from "../support/console";
import { expect, test } from "../support/test";

/**
 * Share links, ported from scripts/smoke.mjs (as it was at ee508ba) lines 575-680: the button copies a link, shows it, and the link
 * opens the same view; a camera, a selected flight, a theme and filters survive the trip, as does a map view;
 * another airport is named; a hash with no usable view is dropped; with no Clipboard API the panel says to copy by
 * hand; replay time does not survive, and says so. Each smoke check keeps its name, as the message of an
 * expect.soft. The opened, reopened and bad-hash pages are second pages of the one context: their consoles are
 * watched too and counted in "share: console stays clean" (the smoke watched only the first page's).
 */

const CARD = "section[aria-label^='Selected flight']";

test.describe("share links", () => {
  test.use({ permissions: ["clipboard-read", "clipboard-write"] });

  test("the link copies, carries the view, and opens on it; another airport, the map, a bad hash", async ({ app, page, lane, consoleProblems }) => {
    // Several WebGL pages, one after another, on SwiftShader.
    test.setTimeout(420_000);
    await app.open("fixture=1&airline=DAL&state=taxiing&theme=dark");
    await app.waitForDiorama(30_000);
    const row = page.locator("#movements-list li button").nth(1);
    const callsign = (await row.innerText()).trim().split(" ")[0].split(String.fromCharCode(10))[0];
    await row.click();
    const carries = "share: the link carries the theme, the filters, the selected flight and the camera";
    await expect.soft(page.locator(`${CARD} h2`), `${carries} (${callsign} selected before the share)`).toHaveText(callsign, { timeout: 20_000 });
    const towerButton = page.getByRole("group", { name: "Camera" }).getByRole("button", { name: "Tower" });
    await towerButton.click();
    await expect.soft(towerButton, `${carries} (Tower pressed before the share)`).toHaveAttribute("aria-pressed", "true", { timeout: 5_000 });
    await poll(() => dioramaRigModeNow(page), (m) => m === "tower", { timeout: 10_000, what: "the rig in Tower" }).catch(() => {});
    await page.getByRole("button", { name: "Share this view" }).click();
    const share = page.locator("section[aria-label='Share this view']");
    const copies = "share: the button copies the link and shows it, selected";
    await expect.soft(share.locator("[data-share-state]"), `${copies} (copied)`).toHaveAttribute("data-share-state", "copied", { timeout: 10_000 });
    const link = await share.getByLabel("Link to this view").inputValue();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect.soft(copied, `${copies} (the clipboard holds the link shown)`).toBe(link);
    const parsed = new URL(link);
    expect
      .soft(
        {
          theme: parsed.searchParams.get("theme"),
          airline: parsed.searchParams.get("airline"),
          state: parsed.searchParams.get("state"),
          flight: parsed.searchParams.get("flight"),
          camera: parsed.searchParams.get("camera"),
          fixture: parsed.searchParams.get("fixture"),
          hash: parsed.hash,
        },
        `${carries} (${link})`,
      )
      .toEqual({ theme: "dark", airline: "DAL", state: "taxiing", flight: callsign, camera: "tower", fixture: "1", hash: "" });
    await expect.soft(share.locator("[data-share-replay]"), "share: nothing says replay time is lost while the picture is live").toHaveCount(0);

    // The first page rests while the link is opened: two WebGL pages on a software GPU starve each other.
    await page.goto("about:blank");
    const opened = await page.context().newPage();
    const openedProblems = watchConsole(opened);
    await opened.goto(link);
    await opened.locator(CARD).waitFor({ timeout: 30_000 });
    const sameView = "share: opening the link lands on the same view: theme, filtered traffic, flight and camera";
    const tower = opened.getByRole("group", { name: "Camera" }).getByRole("button", { name: "Tower" });
    await expect.soft(opened.locator(`${CARD} h2`), `${sameView} (the flight)`).toHaveText(callsign, { timeout: 30_000 });
    await expect.soft(tower, `${sameView} (the camera)`).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
    await expect.soft(opened.locator("main"), `${sameView} (the theme)`).toHaveAttribute("data-theme", "dark");
    // The filtered traffic, as the menu's filters count it (the card stands over the airport's counts).
    await openMenu(opened);
    await opened.locator("button[aria-label^='Filters']").click();
    const shownOf = (await opened.locator("section[aria-label='Filters']").innerText()).replace(/\s+/g, " ");
    await closeMenu(opened);
    expect.soft(shownOf, `${sameView} (the filtered traffic)`).toMatch(/\b7 of 29 aircraft shown/);
    const dropped = "share: the link's flight and camera are taken up and dropped from the address";
    await expect.soft(opened, `${dropped} (flight=)`).not.toHaveURL(/flight=/);
    await expect.soft(opened, `${dropped} (camera=)`).not.toHaveURL(/camera=/);
    await opened.close();

    // Another airport: the link names it, and the flight is looked for there.
    await app.open("fixture=1&airport=dfw");
    await page.locator(".atc-title", { hasText: "DFW" }).waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: "Share this view" }).click();
    const dfw = new URL(await page.locator("section[aria-label='Share this view']").getByLabel("Link to this view").inputValue());
    const names = "share: the link names an airport that is not the default";
    expect.soft(dfw.searchParams.get("airport"), `${names} (${dfw.search})`).toBe("dfw");
    expect.soft(dfw.searchParams.has("theme"), `${names}: no theme (${dfw.search})`).toBe(false);

    // On the map: the position, in the hash, and nothing of the diorama.
    await app.open("fixture=1&airline=DAL", { hash: "#map=6.5/33.5/-84.4" });
    await app.waitForMap(30_000).catch(() => {});
    // Shared once the map's view is in the address.
    await poll(() => app.mapHash(), (h) => !!h, { timeout: 15_000, what: "the map's view in the address" }).catch(() => {});
    await page.getByRole("button", { name: "Share this view" }).click();
    const mapLink = new URL(await page.locator("section[aria-label='Share this view']").getByLabel("Link to this view").inputValue());
    const hash = /^#map=(\d+(\.\d+)?)\/(-?\d+(\.\d+)?)\/(-?\d+(\.\d+)?)/.exec(mapLink.hash);
    const onMap = `share: on the map the link holds the map's position, the filters, and no flight or camera (${mapLink.href})`;
    expect.soft(hash, `${onMap}: a #map= position`).not.toBeNull();
    expect.soft(Math.abs(Number(hash?.[3]) - 33.5), `${onMap}: its latitude within 0.5 of 33.5`).toBeLessThan(0.5);
    expect.soft(mapLink.searchParams.get("airline"), `${onMap}: the filters`).toBe("DAL");
    expect.soft(mapLink.searchParams.has("flight"), `${onMap}: no flight`).toBe(false);
    expect.soft(mapLink.searchParams.has("camera"), `${onMap}: no camera`).toBe(false);
    const reopened = await page.context().newPage();
    const reopenedProblems = watchConsole(reopened);
    await reopened.goto(mapLink.href);
    await expect.soft(reopened.locator("main"), "share: that link opens on the map").toHaveAttribute("data-on-map", { timeout: 30_000 });
    await reopened.close();

    // A hash with a NaN in it (which the map has been known to write) is dropped, and the page opens on the diorama.
    const bad = await page.context().newPage();
    const badProblems = watchConsole(bad);
    await new AppPage(bad, lane).open("fixture=1", { hash: "#map=NaN/NaN/NaN" });
    await bad.locator("#movements-rows li").first().waitFor({ state: "attached", timeout: 30_000 });
    const dropsBad = "share: a hash with no usable view is dropped and the page opens on the diorama";
    expect.soft(await bad.locator("main").getAttribute("data-on-map"), `${dropsBad} (on the diorama)`).toBeNull();
    expect.soft(bad.url(), `${dropsBad} (no NaN in the address)`).not.toContain("NaN");
    expect.soft(badProblems, `${dropsBad} (no page error, and a clean console)`).toEqual([]);
    await bad.close();
    expect.soft([...consoleProblems, ...openedProblems, ...reopenedProblems], "share: console stays clean").toEqual([]);
  });

  test("with no Clipboard API the link is shown selected and the panel says to copy it", async ({ app, page }) => {
    // Where the Clipboard API is missing the field is the way: the panel says to copy by hand.
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true }));
    await app.open("fixture=1");
    await app.waitForDiorama(30_000);
    await page.getByRole("button", { name: "Share this view" }).click();
    const manual = page.locator("section[aria-label='Share this view']");
    const name = "share: with no Clipboard API the link is shown selected and the panel says to copy it";
    await expect.soft(manual.locator("[data-share-state]"), `${name} (manual)`).toHaveAttribute("data-share-state", "manual", { timeout: 10_000 });
    const selected = await manual
      .getByLabel("Link to this view")
      .evaluate((el: HTMLInputElement) => el.value.length > 0 && el.selectionStart === 0 && el.selectionEnd === el.value.length);
    await expect.soft(manual, `${name} (says to copy)`).toContainText("Copy the link below", { useInnerText: true });
    expect.soft(selected, `${name} (selected)`).toBe(true);
  });

  test("while replaying, the panel says replay time can't be shared", async ({ app, page }) => {
    // Replaying: the panel says replay time cannot be shared.
    await app.open("fixture=sequence");
    await app.waitForDiorama(30_000);
    await page.getByRole("button", { name: "10x" }).click();
    await page.getByRole("button", { name: "Share this view" }).click();
    // The panel follows the replay as it starts (share-control.tsx `replaying`).
    await expect.soft(page.locator("[data-share-replay]"), "share: while replaying, the panel says replay time can't be shared").toContainText("Replay time can't be shared", { useInnerText: true, timeout: 10_000 });
  });
});
