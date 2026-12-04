/** What the e2e specs share to drive the Sheet (e2e/chrome/sheet.spec.ts and others): where it stands, what raises it, and the menu and its parts. */

import { sleep, waitForTruthy } from "./page.mjs";

export const CARD = "section[aria-label^='Selected flight']";
export const ROWS = "#movements-rows button";
export const HANDLE = "[data-sheet-handle]";
export const MENU = "[data-open-menu]";
export const SEARCH = "[data-open-search]";
/** The Diorama's cameras, in the airport's pane and the card's. */
export const CAMERAS = "[role='group'][aria-label='Camera']";
export const FOLLOW = `${CARD} [data-follow]`;

/** Presses a control in the page itself, wherever it stands. */
export const press = (page, selector) => page.locator(selector).first().evaluate((el) => el.click());

/** The Sheet's height; null where it is docked. */
export const heightOf = (page) => page.locator("[data-sheet]").getAttribute("data-height");

/** Whether the Sheet is docked (beside the map) rather than at the foot of a phone. */
export const isDocked = async (page) => (await page.locator("[data-sheet]").getAttribute("data-sheet")) === "docked";

/** The Sheet's title row as it reads, its white space collapsed. */
export const headText = async (page) => (await page.locator("[data-sheet-head]").first().innerText()).replace(/\s+/g, " ");

/** Takes the Sheet to a height by its handle, as a reader with no drag would, and waits until it stands there; nothing where it is docked. */
export async function sheetTo(page, height) {
  for (let i = 0; i < 3; i++) {
    const at = await heightOf(page);
    if (at === height || at === null) break;
    await press(page, HANDLE);
    await waitForTruthy(page, `document.querySelector("[data-sheet]").dataset.height !== ${JSON.stringify(at)}`, 5_000);
  }
  await atRest(page);
}

export const heightIs = (page, height) => waitForTruthy(page, `document.querySelector("[data-sheet]").dataset.height === ${JSON.stringify(height)} && document.querySelector("[data-sheet]").dataset.moving === undefined`, 20_000).then(() => true, () => false);

/**
 * The strip of map the Sheet leaves, as it stands now: under the top bar (and any notice) and above the Sheet on a
 * phone held upright, left of the docked panel elsewhere (the whole width while it is hidden). Read at rest.
 */
export const freeStripOf = (page) =>
  page.evaluate(() => {
    const sheet = document.querySelector("[data-sheet]");
    const s = sheet.getBoundingClientRect();
    const top = document.querySelector("[data-top-chrome]").getBoundingClientRect().bottom;
    const docked = sheet.dataset.sheet === "docked";
    const shown = s.width > 0 && sheet.checkVisibility({ visibilityProperty: true });
    return { left: 0, top, right: docked && shown ? s.left : window.innerWidth, bottom: docked ? window.innerHeight : s.top, docked };
  });

/** How many layers Back has to close. */
export const layersAre = (page, n) => waitForTruthy(page, `(history.state?.atcLayers ?? 0) === ${n}`, 20_000).then(() => true, () => false);

/** Once it is at rest. */
export const atRest = (page) => waitForTruthy(page, `document.querySelector("[data-sheet]").dataset.moving === undefined`, 20_000);

/** The menu opened, or left open. */
export async function openMenu(page) {
  if ((await page.locator(MENU).getAttribute("aria-expanded")) !== "true") await press(page, MENU);
  await page.locator("section[aria-label='Menu']").waitFor();
  await atRest(page);
}

export async function closeMenu(page) {
  if ((await page.locator(MENU).getAttribute("aria-expanded")) === "true") await press(page, MENU);
  await page.locator("section[aria-label='Menu']").waitFor({ state: "detached" });
  await atRest(page);
}

/** A button of the menu pressed, by its group and name, and the menu closed again. */
export async function pressInMenu(page, group, name) {
  await openMenu(page);
  await page.getByRole("group", { name: group }).getByRole("button", { name, exact: true }).evaluate((el) => el.click());
  await sleep(50);
  await closeMenu(page);
}

/** Types in search, opened where it is not. */
export async function searchFor(page, text) {
  if (!(await page.locator("#atc-search").count())) await press(page, SEARCH);
  await page.locator("#atc-search").fill(text);
}
