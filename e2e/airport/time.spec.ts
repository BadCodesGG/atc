import { expect, test } from "../support/test";

/**
 * Time, ported from scripts/smoke.mjs (as it was at ee508ba) lines 682-779: the LIVE dot carries the feed's state (682-732; `&feed=`
 * starts the fixture's feed late or offline, as a rate-limited upstream would leave it; the label is what a
 * reader sees), on the Diorama and on the World map, and reduced motion stops its pulse; and the recorded
 * sequence (734-779): the replay plays and seeks through it, the board shows what happened in it, and the docked
 * foot gives the scrubber a row of its own. Each smoke check keeps its name, as the message of an expect.soft.
 */

const soft = expect.configure({ soft: true });
const STATES: [string, string, RegExp][] = [
  ["", "fresh", /^LIVE$/],
  ["&feed=stale", "stale", /^LIVE · \d+ s$/],
  ["&feed=offline", "offline", /^Offline$/],
];

test.describe("the LIVE dot", () => {
  test("carries the feed's state, on the Diorama and on the map, and reduced motion stops its pulse", async ({ app, page }) => {
    // Seven page loads on SwiftShader.
    test.setTimeout(420_000);
    const dot = page.locator("[data-time-bar] [data-live]");
    const label = dot.locator("> span").nth(1);
    const labelText = async () => (await label.innerText({ timeout: 5_000 }).catch(() => "")).trim();
    const animation = () => dot.locator(".live-dot").evaluate((el) => getComputedStyle(el).animationName, undefined, { timeout: 5_000 }).catch(() => "no .live-dot");
    for (const [flag, state, pattern] of STATES) {
      await app.open(`fixture=1${flag}`);
      const reads = `the LIVE dot reads ${state}`;
      await expect.soft(dot, `${reads} (data-live)`).toHaveAttribute("data-live", state, { timeout: 30_000 });
      const text = await labelText();
      expect.soft(text, `${reads} (the label)`).toMatch(pattern);
      if (state === "fresh") expect.soft(await animation(), "the fresh dot pulses").toBe("live-pulse");
      // A frozen fixture has nothing to replay: the speeds are off, as the slider is, and say why.
      if (state === "fresh") {
        for (const name of ["10x", "30x"]) {
          const rate = page.getByRole("button", { name, exact: true });
          const why = `with nothing to replay yet, 10x and 30x are off and say why (${name})`;
          await expect.soft(rate, `${why}: off`).toBeDisabled();
          await expect.soft(rate, `${why}: says why`).toHaveAttribute("title", "Replay builds up while the page is open");
        }
      }
      if (state === "stale") {
        // A software GPU can hold the main thread for a while; the age only has to move on.
        const counts = "the late feed's age keeps counting";
        await soft.poll(labelText, { message: `${counts} (from ${text})`, timeout: 10_000 }).not.toBe(text);
        expect.soft(await labelText(), `${counts} (the label still reads as late)`).toMatch(pattern);
      }
      if (state === "offline") {
        const politely = "offline is said politely and does not pulse";
        await expect.soft(dot.locator("[aria-live='polite']"), `${politely} (said)`).toHaveText("Offline", { useInnerText: true });
        expect.soft(await animation(), `${politely} (no pulse)`).toBe("none");
      }
    }
    // On the world map the dot carries the map's own feed, in the same four states (replay is the diorama's).
    for (const [flag, state, pattern] of STATES) {
      await app.open(`fixture=1${flag}`, { hash: "#map=6.5/33.5/-84.4" });
      const reads = `on the map, the LIVE dot reads ${state}`;
      await expect.soft(app.main, `${reads} (on the map)`).toHaveAttribute("data-on-map", "true", { timeout: 30_000 });
      await expect.soft(dot, `${reads} (data-live)`).toHaveAttribute("data-live", state, { timeout: 15_000 });
      expect.soft(await labelText(), `${reads} (the label)`).toMatch(pattern);
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    await app.open("fixture=1");
    await dot.waitFor({ timeout: 30_000 });
    await soft.poll(animation, { message: "reduced motion stops the pulse", timeout: 5_000 }).toBe("none");
  });
});

test.describe("the recorded sequence", () => {
  test("the replay plays and seeks through it, and the board shows what happened in it", async ({ app, page }) => {
    test.setTimeout(300_000);
    await app.open("fixture=sequence");
    await app.waitForDiorama(60_000);
    await page.locator("#column-tab-board").click();
    await soft.poll(() => page.locator("[data-board] li").count(), { message: "?fixture=sequence fills the board", timeout: 20_000 }).toBeGreaterThan(5);
    const clock = page.locator("[data-time-bar] > time");
    const live = await clock.innerText();
    await page.getByRole("button", { name: "30x", exact: true }).click();
    const replays = "30x replays from the start of the sequence";
    await expect.soft(page.locator("[data-time-bar] button[aria-pressed='true']").first(), `${replays} (30x pressed)`).toHaveText("30x", { timeout: 8_000 });
    await soft.poll(() => clock.innerText(), { message: `${replays} (the clock left ${live})`, timeout: 8_000 }).not.toBe(live);
    await expect.soft(page.locator("[data-time-bar] [data-live]"), "replaying, the LIVE dot is grey").toHaveAttribute("data-live", "replay");
    const scrubber = page.locator("main input[type='range']");
    // The docked Sheet's foot is 400 px wide, on two rows (owner, 2026-12-02): LIVE, the speeds, the clock and Share
    // on one, the scrubber alone on the other, so it has the full 200 px at least. A phone's foot keeps one row.
    const foot = await page.evaluate(() => {
      const box = (el: Element | null | undefined) => el?.getBoundingClientRect();
      const range = box(document.querySelector("[data-sheet-foot] input[type='range']"));
      const liveButton = box(document.querySelector("[data-sheet-foot] [data-live]")?.closest("button"));
      return { width: range?.width ?? 0, ownRow: !!range && !!liveButton && range.top >= liveButton.bottom - 1 };
    });
    const ownRow = "1440x900: the docked foot's scrubber has a row of its own under LIVE and at least 200 px";
    expect.soft(foot.ownRow, `${ownRow} (its own row)`).toBe(true);
    expect.soft(foot.width, `${ownRow} (width)`).toBeGreaterThanOrEqual(200);
    const toLive = async (name: string) => {
      await page.getByRole("button", { name: "LIVE", exact: true }).click();
      await expect.soft(clock, name).toHaveText(live, { timeout: 8_000, useInnerText: true });
    };
    await toLive("LIVE goes back to the end");
    // From LIVE a seek plays on at 1x, so however slow a frame is the thumb moves a second a second: a seek
    // that took lands at 120 and creeps on from there, one that was ignored leaves the thumb at the live end.
    // (At 30x a frozen frame let the thumb run 90 s between two reads, and a restart could overwrite the seek.)
    const end = Number(await scrubber.getAttribute("max"));
    const seekedAt = Date.now();
    await scrubber.fill("120");
    await soft.poll(async () => Number(await scrubber.inputValue()), { message: "the scrubber seeks (the thumb under 200)", timeout: 10_000 }).toBeLessThan(200);
    const seeked = Number(await scrubber.inputValue());
    const waited = (Date.now() - seekedAt) / 1000;
    const seeks = `the scrubber seeks (${end} -> ${seeked} after ${waited.toFixed(1)} s)`;
    expect.soft(end, `${seeks}: the sequence is longer than 200 s`).toBeGreaterThan(200);
    expect.soft(seeked, `${seeks}: at 120 or after`).toBeGreaterThanOrEqual(120);
    expect.soft(seeked, `${seeks}: no further than the time waited`).toBeLessThanOrEqual(120 + waited + 2);
    await expect.soft(page.locator("[data-time-bar] [data-live]"), "a seek leaves LIVE for the replay").toHaveAttribute("data-live", "replay");
    await toLive("LIVE comes back from a seek");
  });
});
