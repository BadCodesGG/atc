import { closeMenu, openMenu, pressInMenu } from "../../scripts/lib/sheet.mjs";
import { type AppPage, poll, steady } from "../support/app";
import { dioramaRig } from "../support/fiber";
import { expect, test } from "../support/test";

/**
 * The Diorama on the frozen fixture, ported from scripts/smoke.mjs (as it was at ee508ba) lines 147-323: every theme draws with a clean
 * console (147-163, one test a theme), and the interaction walk on the light theme at a wide size (165-323, one
 * test, the smoke's step order): a row selects its flight, the card's route and delays, Follow and what lets go
 * of it, the wheel and Reset view, nothing scrolls the page, the keyboard, a camera mode and Escape's order, and
 * the theme switch. Each smoke check keeps its name, as the message of an expect.soft.
 */

const THEMES = ["light", "dark", "satellite"] as const;
/** The share of the canvas's pixels unlike its commonest colour that counts as a picture: a flat fill is about 0. */
const DRAWN = 0.05;
const soft = expect.configure({ soft: true });

/**
 * What the Diorama's canvas shows: the smoke's measure (a screenshot of the canvas's box, which a flat frame
 * compresses to almost nothing: more than 20 000 bytes is a picture) and app.detail's share of its pixels.
 */
async function canvasDraws(app: AppPage): Promise<{ bytes: number; detail: number }> {
  // The diorama's canvas; the world map under it has its own.
  const canvas = app.page.locator("[role='application'] canvas");
  const box = await canvas.boundingBox({ timeout: 30_000 });
  // A software GPU draws slowly; give it time rather than failing on a busy machine.
  const shot = box ? await app.page.screenshot({ clip: box, timeout: 30_000, animations: "allow", caret: "initial" }) : Buffer.alloc(0);
  const detail = await app.detail(canvas.first());
  return { bytes: shot.length, detail };
}

/** Expects the canvas to draw, by both measures, under `name`. */
async function expectDraws(app: AppPage, name: string): Promise<void> {
  const { bytes, detail } = await canvasDraws(app);
  expect.soft(bytes, `${name} (screenshot bytes)`).toBeGreaterThan(20_000);
  expect.soft(detail, `${name} (share of pixels unlike the commonest)`).toBeGreaterThan(DRAWN);
}

test.describe("every theme draws, on the fixture", () => {
  for (const theme of THEMES) {
    test(`${theme} draws with a clean console`, async ({ app, page, consoleProblems }) => {
      await app.open(`fixture=1${theme === "light" ? "" : `&theme=${theme}`}`);
      // The page opens on the airport with nothing picked: its movements' rows are what a load waits for.
      await app.waitForDiorama(30_000);
      await app.drawn(page.locator("[role='application'] canvas").first());
      await expectDraws(app, `${theme}: the WebGL canvas draws`);
      await expect.soft(app.main, `${theme}: page carries the theme`).toHaveAttribute("data-theme", theme);
      expect.soft(consoleProblems, `${theme}: console stays clean`).toEqual([]);
    });
  }
});

test.describe("interaction, on the light theme at a wide size", () => {
  test("the walk: rows, the card, Follow, zoom, Reset view, the keyboard, a camera, Escape, the theme switch", async ({ app, page, consoleProblems }) => {
    // The settle loop alone can take 40 s on SwiftShader, and every step waits for a frame.
    test.setTimeout(420_000);
    await app.open("fixture=1");
    const card = page.locator("section[aria-label^='Selected flight']");
    await app.waitForDiorama(30_000);

    // A row of the movements list selects its flight in the card.
    const rows = page.locator("#movements-list li button");
    const n = await rows.count();
    expect.soft(n, "the movements list has rows").toBeGreaterThan(0);
    const pick = rows.nth(Math.min(1, n - 1));
    const callsign = ((await pick.locator("span.truncate").first().innerText()).split(" ")[0] ?? "").trim();
    await pick.click();
    await expect.soft(card.locator("h2"), "clicking a row selects that flight in the card").toHaveText(callsign, { timeout: 15_000 });

    // A flight with a known route shows it in the card. A picked flight's card stands over the list: Escape
    // closes it, back to the list.
    await page.keyboard.press("Escape");
    await card.waitFor({ state: "detached", timeout: 5_000 }).catch(() => {});
    const routed = page.locator("#movements-list li button", { hasText: / (to|from) [A-Z]{3}/ });
    const routedRows = await routed.count();
    expect.soft(routedRows, "a routed flight shows its route on the card (a routed row in the fixture's top rows)").toBeGreaterThan(0);
    if (routedRows) {
      await routed.first().click();
      // The arrow is hidden from screen readers, which hear a visually hidden "to" instead.
      await expect.soft(card.locator("[data-route]"), "a routed flight shows its route on the card").toHaveText(/[A-Z]{3}\s*→\s*to\s*[A-Z]{3}/, { useInnerText: true });
    }
    await expect.soft(card.locator("[data-delays]"), "the card says what the FAA reports (the fixture: nothing)").toHaveText(/^No FAA delay programs at ATL/, { useInnerText: true });

    // Follow engages, at once, and a drag on the map lets go. The toggle's name says what a press does
    // (Follow, then Stop following) and data-follow carries the state.
    const follow = card.locator("[data-follow]").first();
    const pressed = async () => (await follow.getAttribute("data-follow", { timeout: 5_000 }).catch(() => null)) === "on";
    await follow.click();
    const engages = "Follow this flight engages, its name then Stop following";
    await expect.soft(follow, engages).toHaveAttribute("data-follow", "on", { timeout: 1_000 });
    await expect.soft(follow, engages).toHaveAttribute("aria-label", "Stop following this flight", { timeout: 1_000 });
    // The view buttons still work while following: Zoom in moves the camera, and Follow holds.
    const labelAt = () => page.evaluate(() => document.querySelector<HTMLElement>(".scene-label")?.style.transform ?? "");
    // Wait for Follow's own ease to finish, or the camera moving on its own would pass the check.
    // Readings far enough apart that a frame is drawn between them, even under a software renderer.
    const settle = (): Promise<string | null> => steady(labelAt, "Follow's ease to settle", { timeout: 40_000, every: 2_500 }).catch(() => null);
    const settled = await settle();
    // Docked, zoom is on the map (the Zoom group); a phone's is in the menu.
    await page.getByRole("group", { name: "Zoom" }).getByRole("button", { name: "Zoom in" }).click();
    const zooms = "Zoom in works while following, and Follow holds";
    expect.soft(settled, `${zooms} (Follow's ease settled first)`).not.toBeNull();
    // Until a frame drawn after the zoom has moved the label: a software renderer can take seconds to draw one.
    await soft.poll(labelAt, { message: `${zooms} (the label moved)`, timeout: 20_000 }).not.toBe(settled);
    expect.soft(await pressed(), `${zooms} (Follow holds)`).toBe(true);
    await page.mouse.move(500, 500);
    await page.mouse.down();
    await page.mouse.move(560, 460, { steps: 6 });
    await page.mouse.up();
    await soft.poll(pressed, { message: "dragging the map lets go of the followed flight", timeout: 5_000 }).toBe(false);

    // The wheel zooms, and Reset view goes back to the framed view. Zoomed in close, the airport's
    // labels project far off the screen: the case that once let the page scroll when Reset view, which
    // had focus, went away.
    await page.mouse.move(600, 450);
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, -200);
      // Measures time: the wheel's ticks paced as a hand turns it.
      await page.waitForTimeout(60);
    }
    await steady(labelAt, "the wheel's zoom to settle", { every: 300 });
    // Reset view is in the menu's View group, there while the view has moved.
    const reset = page.locator("section[aria-label='Menu']").getByRole("button", { name: "Reset view" });
    await openMenu(page);
    await expect.soft(reset, "zooming offers Reset view").toBeVisible();
    await closeMenu(page);
    const offscreen = await page.evaluate(() =>
      Math.max(
        ...[...document.querySelectorAll(".scene-label")].map((l) => {
          const r = l.getBoundingClientRect();
          return Math.max(-r.top, -r.left, r.bottom - window.innerHeight, r.right - window.innerWidth);
        }),
      ),
    );
    expect.soft(offscreen, "zoomed in close, labels lie well off the screen (the scroll case is real)").toBeGreaterThan(200);
    // Whatever might try (focus moving, a find in the page, a label scrolled into view), the page must not move.
    const shifted = await page.evaluate(() => {
      const main = document.querySelector("main")!;
      const far = [...document.querySelectorAll(".scene-label")].sort((p, q) => q.getBoundingClientRect().bottom - p.getBoundingClientRect().bottom)[0];
      far?.scrollIntoView();
      main.scrollTop += 300;
      main.scrollLeft += 300;
      const moved = main.scrollTop + main.scrollLeft + window.scrollY + window.scrollX;
      main.scrollTop = main.scrollLeft = 0;
      return moved;
    });
    expect.soft(shifted, "zoomed in close, nothing can scroll the page").toBe(0);
    await openMenu(page);
    await reset.focus({ timeout: 10_000 });
    await reset.click({ timeout: 10_000 });
    await expect.soft(reset, "Reset view returns to the framed view").toHaveCount(0, { timeout: 5_000 });
    await closeMenu(page);
    expect.soft(await page.evaluate(() => document.querySelector("main")!.scrollTop), "nothing scrolls the page").toBe(0);

    // The keyboard moves the view too: the model takes focus, and plus zooms in, as the button does.
    const map = page.getByRole("application");
    await map.focus();
    await page.keyboard.press("+");
    const focused = await map.evaluate((el) => el === document.activeElement);
    expect.soft(focused, "the model takes focus and plus zooms in (focus)").toBe(true);
    await openMenu(page);
    await expect.soft(reset, "the model takes focus and plus zooms in (Reset view offered)").toBeVisible({ timeout: 5_000 });
    await reset.click({ timeout: 10_000 });
    await reset.waitFor({ state: "detached", timeout: 5_000 }).catch(() => {});
    await closeMenu(page);

    // A camera mode keeps the reader in it while they look around: a drag in Drone stays in Drone and
    // moves the view; Escape goes back to the orbit.
    const cameraButton = (name: string) => page.getByRole("group", { name: "Camera" }).getByRole("button", { name, exact: true });
    await cameraButton("Drone").click();
    await poll(() => dioramaRig(page), (r) => r?.mode === "drone" && r.eased, { timeout: 20_000, what: "the rig eased into Drone" });
    const droneAt = await labelAt();
    await page.mouse.move(600, 450);
    await page.mouse.down();
    await page.mouse.move(420, 500, { steps: 8 });
    await page.mouse.up();
    const dragDrone = "a drag in Drone keeps Drone and moves the view";
    // Until a frame drawn after the drag has moved the label.
    await soft.poll(labelAt, { message: `${dragDrone} (the view moved)`, timeout: 20_000 }).not.toBe(droneAt);
    await expect.soft(cameraButton("Drone"), `${dragDrone} (Drone kept)`).toHaveAttribute("aria-pressed", "true", { timeout: 1_000 });
    // Escape closes the picked flight's card first (Back's order: the card is the layer on top), then the camera.
    await page.keyboard.press("Escape");
    const cardFirst = "Escape closes the picked flight's card first, Drone kept";
    await expect.soft(card, `${cardFirst} (the card closed)`).toHaveCount(0, { timeout: 5_000 });
    await expect.soft(cameraButton("Drone"), `${cardFirst} (Drone kept)`).toHaveAttribute("aria-pressed", "true", { timeout: 1_000 });
    await page.keyboard.press("Escape");
    await expect.soft(cameraButton("Orbit"), "Escape goes back to Orbit").toHaveAttribute("aria-pressed", "true", { timeout: 8_000 });
    await poll(() => dioramaRig(page), (r) => r?.mode === "orbit" && r.eased, { timeout: 20_000, what: "the rig eased back to Orbit" }).catch(() => {});

    // The theme switch, in the menu.
    await pressInMenu(page, "Map style", "Dark");
    const themeSwitch = "the theme switch changes the theme and the address";
    await expect.soft(app.main, `${themeSwitch} (the theme)`).toHaveAttribute("data-theme", "dark", { timeout: 5_000 });
    await expect.soft(page, `${themeSwitch} (the address)`).toHaveURL(/theme=dark/, { timeout: 5_000 });
    await app.drawn(page.locator("[role='application'] canvas").first());
    await expectDraws(app, "the switched theme draws");
    expect.soft(consoleProblems, "interaction console stays clean").toEqual([]);
  });
});
