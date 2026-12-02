/**
 * Smoke check for the Sheet's title row in a short landscape window (800x494, where the Sheet is docked at the
 * right): a long airport name must never run under the counts or the row's buttons, and is shown whole in the
 * Sheet under it. scripts/smoke.mjs runs it with the rest; on its own, against a server already running:
 *
 *   SMOKE_URL=http://localhost:3146 node scripts/smoke-title-row.mjs
 */

import { launchChrome } from "./lib/chrome.mjs";
import { openMenu } from "./lib/sheet.mjs";

/** The longest names built, which is what the check is for (src/lib/airports.ts), each in the theme that gives the title the most room taken. */
const CASES = [
  ["atl", "light"],
  ["atl", "dark"],
  ["bwi", "light"],
  ["bwi", "satellite"],
  ["msp", "light"],
  ["bos", "light"],
  ["fll", "light"],
];

const HEAD = "section[aria-label='Airport'] [data-sheet-head]";

export async function titleRowChecks({ browser, base, check }) {
  for (const [code, theme] of CASES) {
    const page = await browser.newPage({ viewport: { width: 800, height: 494 } });
    await page.goto(`${base}/?fixture=1&airport=${code}${theme === "light" ? "" : `&theme=${theme}`}`);
    await page.locator("section[aria-label='Airport'] .counts").first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(800);
    const row = await page.evaluate((HEAD) => {
      const head = document.querySelector(HEAD);
      const box = (el) => el && el.getBoundingClientRect();
      const [title, sub] = [box(head.querySelector("h2")), box(head.querySelector("p"))];
      const buttons = [...head.querySelectorAll("button")].map(box).filter((r) => r.width > 0);
      const counts = box(document.querySelector("section[aria-label='Airport'] .counts"));
      const name = document.querySelector("section[aria-label='Airport'] .counts").previousElementSibling;
      return {
        title: title.right,
        sub: sub && { left: sub.left, right: sub.right, top: sub.top },
        titleBottom: title.bottom,
        buttonsLeft: Math.min(Infinity, ...buttons.map((r) => r.left)),
        headRight: box(head).right,
        countsTop: counts.top,
        name: name.textContent,
        nameWhole: name.scrollWidth <= name.clientWidth + 0.5 && name.getBoundingClientRect().bottom <= counts.top + 0.5,
      };
    }, HEAD);
    check(`800x494 ${code.toUpperCase()} ${theme}: the Sheet's title and its counts end before the row's buttons, inside the row`, row.title <= row.buttonsLeft && (!row.sub || row.sub.right <= row.buttonsLeft) && row.buttonsLeft <= row.headRight, JSON.stringify(row));
    check(`800x494 ${code.toUpperCase()} ${theme}: ... the counts under the title, and the airport's name whole above the counts under the row`, (!row.sub || row.sub.top >= row.titleBottom - 0.5) && row.nameWhole, JSON.stringify(row));
    await page.close();
  }
}

/**
 * The title row's text is not click-through: the subtitle's tooltip and its text selection work. Radar, which was
 * in the title row's gap on a short window, is in the menu now: a real click there turns it on. On the map at 800x494.
 */
export async function titleRowPointerChecks({ browser, base, check }) {
  const page = await browser.newPage({ viewport: { width: 800, height: 494 } });
  // The radar's frames come from a third party; this check is only about whether the toggle can be clicked.
  await page.route(/rainviewer.com/, (route) => route.abort());
  await page.goto(`${base}/?fixture=1#map=6.5/33.5/-84.4`);
  await page.locator("main[data-on-map]").waitFor({ timeout: 30_000 });
  await page.locator("[data-sheet-head] p").first().waitFor({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  const hit = await page.evaluate(() => {
    const subtitle = document.querySelector("[data-sheet-head] p");
    const r = subtitle.getBoundingClientRect();
    return { subtitle: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("p") === subtitle, text: subtitle.textContent };
  });
  check("800x494 on the map: the Sheet's subtitle is the element under its own centre, so its tooltip and its text selection work", hit.subtitle, JSON.stringify(hit));
  await openMenu(page);
  const toggle = page.locator("[data-radar] button");
  const toggleHit = await toggle.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { toggle: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("button") === el, box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] };
  });
  check("800x494 on the map: Radar in the menu is the element under its own centre", toggleHit.toggle, JSON.stringify(toggleHit));
  await toggle.click({ timeout: 5_000 }).catch(() => {});
  check("800x494 on the map: a real click on Radar in the menu turns it on", (await toggle.getAttribute("aria-pressed")) === "true");
  await page.close();
}

// On its own: against a server already running.
if (process.argv[1] && process.argv[1].endsWith("smoke-title-row.mjs")) {
  let failures = 0;
  let total = 0;
  const check = (name, ok, detail = "") => {
    total++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
    if (!ok) failures++;
  };
  const browser = await launchChrome({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  try {
    await titleRowChecks({ browser, base: process.env.SMOKE_URL ?? "http://localhost:3128", check });
    await titleRowPointerChecks({ browser, base: process.env.SMOKE_URL ?? "http://localhost:3128", check });
  } catch (error) {
    check("title row run completed", false, String(error));
  } finally {
    await browser.close();
  }
  console.log(`\n${total - failures}/${total} checks passed`);
  process.exit(failures ? 1 : 0);
}
